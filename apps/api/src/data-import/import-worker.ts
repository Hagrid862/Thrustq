import { HttpException, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  type ImportErrorCode,
  type ImportPhase,
  type ImportReport,
  type ImportSourceKind,
  isFinalImportStatus,
} from '@thrustq/shared/data-import';
import { and, eq } from 'drizzle-orm';
import { CLOCK, type Clock } from '../common/clock.js';
import { errorForLog } from '../common/error-for-log.js';
import { Database } from '../database/database.js';
import { issueImport } from '../database/schema.js';
import type { JobContext } from '../jobs/job.js';
import { Jobs } from '../jobs/jobs.js';
import { PermissionService } from '../permission/permission.service.js';
import { runImportJob, scanImportJob } from './import.jobs.js';
import { buildPreview, type Member } from './import-plan.js';
import { decryptImportToken, IMPORT_TOKEN_KEY } from './import-secret.js';
import { findAdoptable, readLinks, writeImport } from './import-writer.js';
import { type SourceClient, SourceError } from './source.js';
import { SourceFactory } from './source-factory.js';

type ImportRow = typeof issueImport.$inferSelect;

/** How long a preview waits for its mapping before the token is taken back. */
export const PREVIEW_TOKEN_MINUTES = 60;

/** The longest wait for a source's rate limit in a job. */
const MAX_RATE_LIMIT_WAIT_MS = 15 * 60_000;

/** How often reading saves its progress, at most: a page of a source is a request anyway. */
const READ_PROGRESS_MS = 500;

/** The import was canceled, or ended by someone else: the job has nothing left to do. */
class Stopped extends Error {}

/** A failure that another attempt would meet again. */
class ImportFailed extends Error {
  constructor(readonly code: ImportErrorCode) {
    super(`import failed: ${code}`);
  }
}

const PERMANENT: readonly ImportErrorCode[] = ['token_rejected', 'no_access', 'not_found', 'too_large'];

/** The columns that end an import: its token goes with every end. */
export const ended = (status: 'done' | 'failed' | 'canceled') => ({
  status,
  tokenEncrypted: null,
  tokenExpiresAt: null,
  progress: null,
  finishedAt: new Date(),
});

/** Runs the two jobs of an import (docs/guides/import-in-app.md#background-jobs). */
@Injectable()
export class ImportWorker implements OnModuleInit {
  private readonly logger = new Logger(ImportWorker.name);

  constructor(
    private readonly database: Database,
    private readonly jobs: Jobs,
    private readonly permissions: PermissionService,
    private readonly sources: SourceFactory,
    @Inject(IMPORT_TOKEN_KEY) private readonly key: Buffer,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit() {
    this.jobs.register(scanImportJob, ({ importId }, context) => this.scan(importId, context));
    this.jobs.register(runImportJob, ({ importId }, context) => this.run(importId, context));
  }

  async scan(importId: string, context: JobContext): Promise<void> {
    await this.attempt(importId, 'scanning', scanImportJob.retry.limit, context, async (row, source) => {
      const data = await source.read(row.containerId ?? '', this.reading(row, context));
      const actor = { userId: row.createdBy, workspaceId: row.workspaceId };
      const links = await readLinks(this.database.db, row.workspaceId, row.source);
      const unlinked = data.issues.filter((issue) => !links.issues.has(issue.externalId));
      const adoptable = await findAdoptable(this.database.db, { actor, source: row.source }, unlinked);
      const preview = buildPreview(
        data,
        await this.members(row.workspaceId),
        new Set([...links.issues.keys(), ...adoptable.keys()]),
      );
      await this.save(row, {
        status: 'ready',
        preview,
        progress: null,
        tokenExpiresAt: this.minutesFromNow(PREVIEW_TOKEN_MINUTES),
      });
    });
  }

  async run(importId: string, context: JobContext): Promise<void> {
    await this.attempt(importId, 'importing', runImportJob.retry.limit, context, async (row, source) => {
      const { mapping } = row;
      if (!mapping) throw new ImportFailed('internal');
      const actor = { userId: row.createdBy, workspaceId: row.workspaceId };
      const project = await this.permissions.findVisibleProject(this.database.db, actor, mapping.projectId);
      if (!project || project.archivedAt) throw new ImportFailed('project_unavailable');
      const data = await source.read(row.containerId ?? '', this.reading(row, context));
      const report = await writeImport(
        {
          db: this.database.db,
          permissions: this.permissions,
          now: () => this.clock.now(),
          logger: this.logger,
          checkpoint: (phase, done, total, sofar) => this.checkpoint(row, context, phase, done, total, sofar),
        },
        { importId, actor, source: row.source, mapping },
        data,
      );
      await this.save(row, { ...ended('done'), report });
      this.logger.log(
        `import ${importId}: done, ${report.issuesCreated} issues made, ${report.issuesSkipped} there already, ${report.failed} failed`,
      );
    });
  }

  /**
   * One attempt of a job: the import while it is still in `status`, with its token, and a person who is still an owner.
   * A failure another attempt can't mend, or the last attempt's, ends the import and drops the token.
   */
  private async attempt(
    importId: string,
    status: 'scanning' | 'importing',
    retryLimit: number,
    context: JobContext,
    work: (row: ImportRow, source: SourceClient) => Promise<void>,
  ): Promise<void> {
    const [row] = await this.database.db.select().from(issueImport).where(eq(issueImport.id, importId));
    if (!row || row.status !== status) return;
    try {
      await work(row, await this.sourceOf(row, context.signal));
    } catch (error) {
      if (error instanceof Stopped) return;
      const code: ImportErrorCode =
        error instanceof ImportFailed || error instanceof SourceError ? error.code : 'internal';
      const permanent = error instanceof ImportFailed || PERMANENT.includes(code);
      if (!permanent && context.retryCount < retryLimit) throw error;
      await this.fail(row, code);
      // The message names the code alone; a stack of an unexpected error has no token (it never leaves `sources`).
      this.logger.warn(
        `import ${importId}: failed, ${code}${code === 'internal' ? `: ${errorForLog(error).split('\n', 1)[0]}` : ''}`,
      );
      if (!permanent) throw error;
    }
  }

  private async sourceOf(row: ImportRow, signal: AbortSignal): Promise<SourceClient> {
    await this.assertStillOwner(row);
    const expired = !row.tokenExpiresAt || row.tokenExpiresAt <= new Date();
    const token = !expired && row.tokenEncrypted ? decryptImportToken(this.key, row.id, row.tokenEncrypted) : null;
    if (token === null) throw new ImportFailed('expired');
    return this.sources.make(row.source as ImportSourceKind, token, { maxWaitMs: MAX_RATE_LIMIT_WAIT_MS, signal });
  }

  private async assertStillOwner(row: ImportRow): Promise<void> {
    try {
      await this.permissions.assertOwner(this.database.db, { userId: row.createdBy, workspaceId: row.workspaceId });
    } catch (error) {
      // A refusal ends the import; a database error is tried again.
      if (error instanceof HttpException) throw new ImportFailed('not_allowed');
      throw error;
    }
  }

  /** While the source is read: how much came, saved now and then, and whether to go on. */
  private reading(row: ImportRow, context: JobContext): (count: number) => Promise<void> {
    let saved = 0;
    return async (count) => {
      context.signal.throwIfAborted();
      if (Date.now() - saved < READ_PROGRESS_MS) return;
      saved = Date.now();
      await this.save(row, { progress: { phase: 'reading', done: count, total: 0 } });
    };
  }

  private async checkpoint(
    row: ImportRow,
    context: JobContext,
    phase: ImportPhase,
    done: number,
    total: number,
    report: ImportReport,
  ): Promise<void> {
    context.signal.throwIfAborted();
    // Who lost the owner role meanwhile imports nothing more.
    await this.assertStillOwner(row);
    await this.save(row, { progress: { phase, done, total }, report });
  }

  /** Writes to the import only while it is in the status this attempt found it in: a cancel stops the job here. */
  private async save(row: ImportRow, values: Partial<typeof issueImport.$inferInsert>): Promise<void> {
    const written = await this.database.db
      .update(issueImport)
      .set(values)
      .where(and(eq(issueImport.id, row.id), eq(issueImport.status, row.status)))
      .returning({ id: issueImport.id });
    if (written.length === 0) throw new Stopped();
  }

  private async fail(row: ImportRow, errorCode: ImportErrorCode): Promise<void> {
    const [current] = await this.database.db
      .select({ status: issueImport.status })
      .from(issueImport)
      .where(eq(issueImport.id, row.id));
    if (!current || isFinalImportStatus(current.status)) return;
    await this.database.db
      .update(issueImport)
      .set({ ...ended('failed'), errorCode })
      .where(and(eq(issueImport.id, row.id), eq(issueImport.status, row.status)));
  }

  private async members(workspaceId: string): Promise<Member[]> {
    const rows = await this.permissions.listMembers(this.database.db, workspaceId);
    return rows.flatMap(({ userId, name, email, removedAt }) =>
      removedAt ? [] : [{ userId, name: name ?? '', email }],
    );
  }

  private minutesFromNow(minutes: number): Date {
    return new Date(Date.now() + minutes * 60_000);
  }
}
