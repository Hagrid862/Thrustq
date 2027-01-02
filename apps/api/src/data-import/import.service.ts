import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  type CreateDataImport,
  type DataImport,
  type DataImportList,
  type ImportContainer,
  type ImportSourceKind,
  isFinalImportStatus,
  type StartDataImport,
} from '@thrustq/shared/data-import';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { type Client, Database, isAnyUuid } from '../database/database.js';
import { issueImport, label, project, teamStatus } from '../database/schema.js';
import { Jobs } from '../jobs/jobs.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { runImportJob, scanImportJob } from './import.jobs.js';
import { encryptImportToken, IMPORT_TOKEN_KEY } from './import-secret.js';
import { ended, PREVIEW_TOKEN_MINUTES } from './import-worker.js';
import { SOURCE_NAMES, SourceError } from './source.js';
import { SourceFactory } from './source-factory.js';

type ImportRow = typeof issueImport.$inferSelect;

/** How long a token may wait for a scan to finish, and an import to finish: the cleanup takes it after that. */
const SCAN_TOKEN_MINUTES = 3 * 60;
const RUN_TOKEN_MINUTES = 24 * 60;
/** Imports listed, the newest first. */
const LISTED = 20;

/** PostgreSQL's `unique_violation`: another import of the workspace is running. */
const isUniqueViolation = (error: unknown): boolean =>
  (error as { cause?: { code?: unknown } } | null)?.cause?.code === '23505';

function sourceTrouble(source: ImportSourceKind, error: unknown): Error {
  if (!(error instanceof SourceError)) return error as Error;
  const name = SOURCE_NAMES[source];
  if (error.code === 'token_rejected') return new BadRequestException(`${name} did not accept the token`);
  if (error.code === 'no_access') {
    return new BadRequestException(`The token does not have the access ${name} asks for`);
  }
  if (error.code === 'rate_limited') {
    return new BadRequestException(`${name} is limiting requests with this token. Try again in a while.`);
  }
  return new BadRequestException(`Could not reach ${name}. Try again.`);
}

/**
 * The import of issues from GitHub and Linear (docs/guides/import-in-app.md). Owners only, as the other integrations:
 * someone in no workspace gets 404, a member 403. An import is continued only by the person whose token it holds; any
 * owner sees it and can cancel it.
 */
@Injectable()
export class DataImports {
  private readonly logger = new Logger(DataImports.name);

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly jobs: Jobs,
    private readonly sources: SourceFactory,
    @Inject(IMPORT_TOKEN_KEY) private readonly key: Buffer,
  ) {}

  async list(userId: string, workspaceId?: string): Promise<DataImportList> {
    const actor = await this.ownerActor(this.database.db, userId, workspaceId);
    const rows = await this.database.db
      .select()
      .from(issueImport)
      .where(eq(issueImport.workspaceId, actor.workspaceId))
      .orderBy(desc(issueImport.createdAt), desc(issueImport.id))
      .limit(LISTED);
    return {
      imports: rows.map((row) => {
        const { id, source, status, mine, container, report, error, createdAt, finishedAt } = view(row, userId);
        return { id, source, status, mine, container, report, error, createdAt, finishedAt };
      }),
    };
  }

  async get(userId: string, importId: string, workspaceId?: string): Promise<DataImport> {
    const actor = await this.ownerActor(this.database.db, userId, workspaceId);
    return view(await this.row(this.database.db, actor, importId), userId);
  }

  /** Checks the token with its source and keeps it, encrypted, for the steps that follow. */
  async create(userId: string, input: CreateDataImport, workspaceId?: string): Promise<DataImport> {
    const actor = await this.ownerActor(this.database.db, userId, workspaceId);
    let containers: ImportContainer[];
    try {
      containers = await this.sources.make(input.source, input.token, { maxWaitMs: 0, attempts: 2 }).containers();
    } catch (error) {
      throw sourceTrouble(input.source, error);
    }
    return this.database.transaction(async (tx) => {
      await this.permissions.assertOwner(tx, actor);
      // A person's token waits for one import at a time: their drafts left open end here.
      await tx
        .update(issueImport)
        .set(ended('canceled'))
        .where(
          and(
            eq(issueImport.workspaceId, actor.workspaceId),
            eq(issueImport.createdBy, userId),
            inArray(issueImport.status, ['connected', 'ready']),
          ),
        );
      // The id is needed before the row: the token is bound to it.
      const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`);
      const id = rows[0]?.id ?? '';
      const [row] = await tx
        .insert(issueImport)
        .values({
          id,
          workspaceId: actor.workspaceId,
          createdBy: userId,
          source: input.source,
          status: 'connected',
          containers,
          tokenEncrypted: encryptImportToken(this.key, id, input.token),
          tokenExpiresAt: minutesFromNow(PREVIEW_TOKEN_MINUTES),
        })
        .returning();
      if (!row) throw new Error('The import was not made');
      this.logger.log(`import ${id} from ${input.source} made in workspace ${actor.workspaceId}`);
      return view(row, userId);
    });
  }

  /** Picks the repository or team and reads it for the preview, in the background. */
  async scan(userId: string, importId: string, containerId: string, workspaceId?: string): Promise<DataImport> {
    return this.step(userId, importId, workspaceId, ['connected', 'ready'], async (tx, row) => {
      if (!row.containers.some((container) => container.id === containerId)) throw new NotFoundException();
      await this.jobs.enqueue(tx, scanImportJob, { importId });
      return {
        status: 'scanning',
        containerId,
        preview: null,
        report: null,
        progress: { phase: 'queued', done: 0, total: 0 },
        tokenExpiresAt: minutesFromNow(SCAN_TOKEN_MINUTES),
      };
    });
  }

  /** Takes the mapping and makes the issues, in the background. */
  async start(userId: string, importId: string, input: StartDataImport, workspaceId?: string): Promise<DataImport> {
    return this.step(userId, importId, workspaceId, ['ready'], async (tx, row, actor) => {
      const target = await this.permissions.assertCanSeeProject(tx, actor, input.projectId);
      if (target.archivedAt) throw new BadRequestException('The project is archived');
      const statusIds = input.statuses.flatMap((entry) => entry.statusId ?? []);
      if (statusIds.length > 0) {
        const found = await tx
          .select({ id: teamStatus.id, category: teamStatus.category })
          .from(teamStatus)
          .innerJoin(project, eq(project.teamId, teamStatus.teamId))
          .where(and(eq(project.id, target.id), isAnyUuid(teamStatus.id, statusIds)));
        const categories = new Map(found.map((status) => [status.id, status.category]));
        if (input.statuses.some((entry) => entry.statusId && categories.get(entry.statusId) !== entry.status)) {
          throw new BadRequestException("A status is not one of the project's team");
        }
      }
      const labelIds = [...new Set(input.labels.flatMap((entry) => (entry.action === 'map' ? [entry.labelId] : [])))];
      if (labelIds.length > 0) {
        const found = await tx
          .select({ id: label.id })
          .from(label)
          .where(
            and(eq(label.workspaceId, actor.workspaceId), isAnyUuid(label.id, labelIds), eq(label.isGroup, false)),
          );
        if (found.length !== labelIds.length) throw new BadRequestException('A label is not one of the workspace');
      }
      const userIds = [...new Set(input.people.map((entry) => entry.userId))];
      const members = await this.permissions.lockCurrentMembers(tx, actor.workspaceId, userIds);
      if (members.length !== userIds.length) {
        throw new BadRequestException('A person is not a member of the workspace');
      }
      await this.jobs.enqueue(tx, runImportJob, { importId: row.id });
      return {
        status: 'importing',
        projectId: target.id,
        mapping: input,
        report: null,
        progress: { phase: 'queued', done: 0, total: 0 },
        tokenExpiresAt: minutesFromNow(RUN_TOKEN_MINUTES),
      };
    });
  }

  /** Stops an import and drops its token. What it already made stays. An import that ended is answered as it is. */
  async cancel(userId: string, importId: string, workspaceId?: string): Promise<DataImport> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerActor(tx, userId, workspaceId);
      const current = await this.row(tx, actor, importId, true);
      if (isFinalImportStatus(current.status)) return view(current, userId);
      const [row] = await tx.update(issueImport).set(ended('canceled')).where(eq(issueImport.id, importId)).returning();
      if (!row) throw new NotFoundException();
      this.logger.log(`import ${importId} canceled`);
      return view(row, userId);
    });
  }

  /** One step of the person's own import: the row locked, in one of `from`, then changed as `work` says. */
  private async step(
    userId: string,
    importId: string,
    workspaceId: string | undefined,
    from: readonly ImportRow['status'][],
    work: (
      tx: Parameters<Parameters<Database['transaction']>[0]>[0],
      row: ImportRow,
      actor: Actor,
    ) => Promise<Partial<typeof issueImport.$inferInsert>>,
  ): Promise<DataImport> {
    try {
      return await this.database.transaction(async (tx) => {
        const actor = await this.ownerActor(tx, userId, workspaceId);
        const row = await this.row(tx, actor, importId, true);
        if (row.createdBy !== userId) throw new ForbiddenException('Only who made this import can continue it');
        if (!from.includes(row.status)) throw new ConflictException('The import is not at this step');
        if (!row.tokenEncrypted || !row.tokenExpiresAt || row.tokenExpiresAt <= new Date()) {
          throw new ConflictException('The token was removed. Start a new import.');
        }
        const [changed] = await tx
          .update(issueImport)
          .set(await work(tx, row, actor))
          .where(eq(issueImport.id, importId))
          .returning();
        if (!changed) throw new NotFoundException();
        return view(changed, userId);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('Another import is running in this workspace');
      throw error;
    }
  }

  private async row(client: Client, actor: Actor, importId: string, lock = false): Promise<ImportRow> {
    const query = client
      .select()
      .from(issueImport)
      .where(and(eq(issueImport.id, importId), eq(issueImport.workspaceId, actor.workspaceId)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw new NotFoundException();
    return row;
  }

  private async ownerActor(client: Client, userId: string, workspaceId?: string): Promise<Actor> {
    const actor = await this.permissions.actingWorkspace(client, userId, workspaceId);
    await this.permissions.assertOwner(client, actor);
    return actor;
  }
}

const minutesFromNow = (minutes: number): Date => new Date(Date.now() + minutes * 60_000);

/** What the API answers: never the token, nor whether it is there. */
function view(row: ImportRow, userId: string): DataImport {
  return {
    id: row.id,
    source: row.source,
    status: row.status,
    mine: row.createdBy === userId,
    // The repositories and teams are of the token's person: nobody else needs their names.
    containers: row.createdBy === userId && !isFinalImportStatus(row.status) ? row.containers : [],
    container: row.containers.find((container) => container.id === row.containerId)?.name ?? null,
    projectId: row.projectId,
    // Read with the token of who started it, so it is theirs alone to see.
    preview: row.createdBy === userId && (row.status === 'ready' || row.status === 'importing') ? row.preview : null,
    progress: row.progress,
    report: row.report,
    error: row.errorCode,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}
