import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CONFIG, type Config } from '../config/config.js';
import { Database, type Transaction } from '../database/database.js';
import {
  activityEvent,
  change,
  comment,
  githubApp,
  githubSync,
  githubSyncedComment,
  githubSyncedIssue,
  issue,
  issueAlias,
  issueImportLink,
  project,
  team,
  workspaceCounter,
} from '../database/schema.js';
import { isPaused } from '../github/github-paused.js';
import { defineJob } from '../jobs/job.js';
import { Jobs } from '../jobs/jobs.js';
import { captureError } from '../monitoring/monitoring.js';
import { PermissionService } from '../permission/permission.service.js';
import { WEBHOOK_SECRET_KEY } from '../webhook/webhook-secret.js';
import { commentSchema, issueSchema, repositorySchema } from './github-api.js';
import type { GithubAppRow } from './github-app.service.js';
import { decryptAppSecret } from './github-app-secrets.js';
import { type AppKey, GithubClient, GithubError } from './github-client.js';
import { markGithubIssue } from './github-issue-marks.js';
import { LEASE, SWEEP_DUE } from './github-lease.js';
import { keptAfterPause } from './github-merge.js';
import { GithubPullRequests } from './github-pull-requests.service.js';
import {
  GithubReconcile,
  type GithubSyncRow,
  ImportLimitReached,
  RepositoryRenamed,
  RepositoryUnavailable,
  type SyncContext,
} from './github-reconcile.service.js';
import { syncPause } from './github-sync-pause.js';

export const githubSyncJob = defineJob({
  name: 'github.sync',
  payload: z.strictObject({}),
  // The next run is the retry: what failed stays marked.
  retry: { limit: 0, delaySeconds: 0, backoff: false },
  timeoutSeconds: 300,
  concurrency: 'singleton',
});

/** Every ten seconds; the first field is seconds. */
export const GITHUB_SYNC_CRON = '*/10 * * * * *';

/** How often GitHub is asked what changed, for deliveries that never came. */
export const SWEEP_EVERY_MS = 10 * 60_000;
/** The most issues one sync handles in a run. */
const ISSUES_PER_RUN = 20;
/** The most changes of the log one sync reads in a run. */
const CHANGES_PER_RUN = 2000;
/** After this many failures in a row an issue is left until something changes it again. */
const MAX_ATTEMPTS = 8;

/** Minutes to wait after the given number of failures: 1, 2, 4 and so on, up to an hour. */
export const retryAfter = (attempts: number) => sql`now() + make_interval(mins => ${Math.min(2 ** attempts, 60)}::int)`;

/**
 * The GitHub App's background work (docs/architecture/github-app.md): reads the change log for what to send, asks GitHub
 * for what deliveries may have missed, brings marked issues together, writes linkback comments and reads checks and
 * reviews. One run at a time across every API instance. No transaction is open while GitHub is asked.
 */
@Injectable()
export class GithubSyncJob implements OnModuleInit {
  private readonly logger = new Logger(GithubSyncJob.name);
  /** Syncs whose repository could not be asked, and until when they are left alone. */
  private readonly backoff = new Map<string, number>();

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly github: GithubClient,
    private readonly reconcile: GithubReconcile,
    private readonly pullRequests: GithubPullRequests,
    private readonly jobs: Jobs,
    @Inject(WEBHOOK_SECRET_KEY) private readonly key: Buffer,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  onModuleInit() {
    // Registered without a schedule while the app is off, so that one written while it was on is removed.
    this.jobs.register(
      githubSyncJob,
      async (_payload, { signal }) => this.run(signal),
      this.config.GITHUB_APP === 'on' ? { cron: GITHUB_SYNC_CRON, timeZone: 'UTC' } : undefined,
    );
  }

  async run(signal?: AbortSignal): Promise<void> {
    // A job queued before the app was turned off does nothing either.
    if (this.config.GITHUB_APP !== 'on') return;
    const apps = await this.database.db.select().from(githubApp).orderBy(asc(githubApp.id));
    for (const app of apps) {
      if (signal?.aborted) return;
      try {
        await this.app(app, signal);
      } catch (error) {
        this.report(`app ${app.appId}`, error);
      }
    }
  }

  private async app(app: GithubAppRow, signal?: AbortSignal): Promise<void> {
    if (await isPaused(this.permissions, this.database.db, app)) return;
    const privateKey = decryptAppSecret(this.key, app.workspaceId, 'private_key', app.privateKeyEncrypted);
    if (privateKey === null) return;
    const key: AppKey = { appId: app.appId, privateKey };

    const syncs = await this.database.db
      .select({
        sync: githubSync,
        projectAccess: project.access,
        teamAccess: team.access,
        archivedAt: project.archivedAt,
      })
      .from(githubSync)
      .innerJoin(project, eq(project.id, githubSync.projectId))
      .innerJoin(team, eq(team.id, project.teamId))
      .where(eq(githubSync.appId, app.id))
      .orderBy(asc(githubSync.id));
    for (const { sync, projectAccess, teamAccess, archivedAt } of syncs) {
      if (signal?.aborted) return;
      try {
        const paused = syncPause({ ...sync, projectAccess, teamAccess });
        if (paused) await this.hold(sync, paused !== 'no_access');
        else if (!archivedAt) {
          const released = await this.release(sync);
          if (released) await this.sync({ app, key, sync: released }, signal);
        }
      } catch (error) {
        this.report(`sync ${sync.id}`, error);
      }
    }
    await this.pullRequests.linkbacks(app, key, signal);
    await this.pullRequests.statuses(app, key, signal);
  }

  /** Notes that nothing of this time may go out, so it is not sent when the sync runs again. */
  private async hold(sync: GithubSyncRow, secret: boolean): Promise<void> {
    if (!secret || sync.heldAt !== null) return;
    await this.database.db.update(githubSync).set({ heldAt: sql`now()` }).where(eq(githubSync.id, sync.id));
  }

  /**
   * After a pause for privacy, what Thrustq holds now counts as already seen, and only what is written from here on is
   * sent. A field changed meanwhile is kept from GitHub's text too. `null` when the sync is paused after all.
   */
  private async release(sync: GithubSyncRow): Promise<GithubSyncRow | null> {
    if (sync.heldAt === null) return sync;
    return this.database.transaction(async (tx) => {
      // The sync first: a trigger that would hold it again waits until this is done.
      const [current] = await tx.select().from(githubSync).where(eq(githubSync.id, sync.id)).for('update');
      if (!current || (await this.pauseOf(current, tx))) return null;
      // Nothing is sent over an import, so what changed here still counts as changed.
      if (current.direction === 'two_way') await this.seenNow(tx, sync.id);
      const [counter] = await tx
        .select({ lastSeq: workspaceCounter.lastSeq })
        .from(workspaceCounter)
        .where(eq(workspaceCounter.workspaceId, sync.workspaceId));
      const [released] = await tx
        .update(githubSync)
        .set({ heldAt: null, localSince: sql`now()`, changeSeq: counter?.lastSeq ?? 0 })
        .where(eq(githubSync.id, sync.id))
        .returning();
      return released ?? null;
    });
  }

  private async seenNow(tx: Transaction, syncId: string): Promise<void> {
    const mapped = await tx
      .select()
      .from(githubSyncedIssue)
      .where(eq(githubSyncedIssue.syncId, syncId))
      .orderBy(asc(githubSyncedIssue.id))
      .for('update');
    // A comment edited while nothing was sent counts as seen, and one not posted yet never is.
    await tx.execute(sql`
      update ${githubSyncedComment} as s set local_body = c.body
      from ${comment} as c, ${githubSyncedIssue} as i
      where c.id = s.comment_id and i.id = s.synced_issue_id and i.sync_id = ${syncId}::uuid and s.origin = 'thrustq'`);
    await tx.execute(sql`
      update ${githubSyncedComment} as s set dropped = true
      from ${githubSyncedIssue} as i
      where i.id = s.synced_issue_id and i.sync_id = ${syncId}::uuid and s.origin = 'thrustq'
        and s.github_comment_id is null`);
    for (const row of mapped) {
      if (!row.issueId) continue;
      // Waiting to be published: written while nothing may be sent.
      if (row.number === null) {
        await tx.delete(githubSyncedIssue).where(eq(githubSyncedIssue.id, row.id));
        continue;
      }
      const local = await this.reconcile.local(tx, row.issueId);
      if (!local) continue;
      await tx
        .update(githubSyncedIssue)
        .set({
          localSnapshot: { ...local.snapshot, kept: keptAfterPause(row.localSnapshot, local.snapshot) },
        })
        .where(eq(githubSyncedIssue.id, row.id));
    }
  }

  private async pauseOf(sync: GithubSyncRow, client: Transaction | Database['db'] = this.database.db) {
    const [place] = await client
      .select({ projectAccess: project.access, teamAccess: team.access })
      .from(project)
      .innerJoin(team, eq(team.id, project.teamId))
      .where(eq(project.id, sync.projectId));
    return place ? syncPause({ ...sync, ...place }) : null;
  }

  private async sync(context: SyncContext, signal?: AbortSignal): Promise<void> {
    if ((this.backoff.get(context.sync.id) ?? 0) > Date.now()) return;
    await this.readChanges(context.sync);
    if (Date.now() - context.sync.sweptAt.getTime() >= SWEEP_EVERY_MS) {
      // What the sweep learnt (a new name, a repository now public) holds from this run on.
      const swept = await this.trySweep(context);
      if (!swept || (await this.pauseOf(swept))) return;
      context = { ...context, sync: swept };
      // What kept the sweep from working is over.
      await this.clearProblem(swept.id);
    }

    const due = await this.database.db
      .select({ id: githubSyncedIssue.id, attempts: githubSyncedIssue.attempts, dirtyAt: githubSyncedIssue.dirtyAt })
      .from(githubSyncedIssue)
      .where(and(eq(githubSyncedIssue.syncId, context.sync.id), lte(githubSyncedIssue.dirtyAt, sql`now()`)))
      .orderBy(asc(githubSyncedIssue.dirtyAt), asc(githubSyncedIssue.id))
      .limit(ISSUES_PER_RUN);
    for (const row of due) {
      if (signal?.aborted) return;
      const [taken] = await this.database.db
        .update(githubSyncedIssue)
        .set({ dirtyAt: LEASE })
        .where(eq(githubSyncedIssue.id, row.id))
        .returning({ lease: sql<string>`${githubSyncedIssue.dirtyAt}::text` });
      if (!taken) continue;
      try {
        await this.reconcile.issue(context, row.id);
        await this.database.db
          .update(githubSyncedIssue)
          .set({
            attempts: 0,
            dirtyAt: sql`nullif(${githubSyncedIssue.dirtyAt}, ${taken.lease}::timestamptz)`,
          })
          .where(eq(githubSyncedIssue.id, row.id));
      } catch (error) {
        // Only while the row still has this run's mark: one made meanwhile stays.
        const stillTaken = and(
          eq(githubSyncedIssue.id, row.id),
          sql`${githubSyncedIssue.dirtyAt} = ${taken.lease}::timestamptz`,
        );
        if (error instanceof RepositoryRenamed) {
          await this.database.db.update(githubSyncedIssue).set({ dirtyAt: sql`now()` }).where(stillTaken);
          return;
        }
        if (error instanceof RepositoryUnavailable) {
          await this.database.db
            .update(githubSyncedIssue)
            .set({ dirtyAt: retryAfter(0) })
            .where(stillTaken);
          // The next run sweeps, which keeps saying so for as long as it is so.
          await this.database.db
            .update(githubSync)
            .set({ problem: error.message, sweptAt: SWEEP_DUE })
            .where(eq(githubSync.id, context.sync.id));
          return;
        }
        const limited = error instanceof ImportLimitReached;
        const until = error instanceof GithubError ? error.retryAt : null;
        const attempts = limited || until ? row.attempts : row.attempts + 1;
        await this.database.db
          .update(githubSyncedIssue)
          .set({
            attempts,
            dirtyAt: until ?? (attempts >= MAX_ATTEMPTS ? null : limited ? retryAfter(4) : retryAfter(attempts)),
          })
          .where(stillTaken);
        if (limited) continue;
        this.report(`sync ${context.sync.id}`, error);
        await this.problem(
          context.sync.id,
          error instanceof GithubError ? error.message : 'An issue could not be synced',
        );
        // The limit is the installation's: nothing else will pass either.
        if (until) return;
      }
    }
    if (due.length > 0) await this.clearProblem(context.sync.id);
  }

  /** An error of the sync as a whole is over once nothing of it is failing. One that names an issue is its own. */
  private async clearProblem(syncId: string): Promise<void> {
    await this.database.db
      .update(githubSync)
      .set({ problem: null })
      .where(
        and(
          eq(githubSync.id, syncId),
          sql`not starts_with(${githubSync.problem}, '#')`,
          sql`not exists (select 1 from ${githubSyncedIssue} where ${githubSyncedIssue.syncId} = ${githubSync.id}
            and ${githubSyncedIssue.attempts} > 0)`,
        ),
      );
  }

  private async problem(syncId: string, problem: string): Promise<void> {
    await this.database.db.update(githubSync).set({ problem }).where(eq(githubSync.id, syncId));
  }

  /** The sweep, or `null` when the repository can't be asked: the owner is told, and it is asked again later. */
  private async trySweep(context: SyncContext): Promise<GithubSyncRow | null> {
    try {
      return await this.sweep(context);
    } catch (error) {
      if (error instanceof GithubError && (error.gone || error.status === 422)) {
        this.github.forget(context.key.appId);
        await this.database.db.update(githubSync).set({ lostAccess: true }).where(eq(githubSync.id, context.sync.id));
        return null;
      }
      this.backoff.set(context.sync.id, Date.now() + 60_000);
      if (!(error instanceof GithubError || error instanceof RepositoryUnavailable)) throw error;
      await this.problem(context.sync.id, error.message);
      return null;
    }
  }

  /**
   * Marks the issues that changed here, from the change log, and notes those made since that are to be published. Every
   * change to an issue writes an Activity entry, so labels and deleted comments are found too.
   */
  private async readChanges(sync: GithubSyncRow): Promise<void> {
    if (sync.direction !== 'two_way') return;
    await this.database.transaction(async (tx) => {
      const [counter] = await tx
        .select({ lastSeq: workspaceCounter.lastSeq, expiredSeq: workspaceCounter.expiredSeq })
        .from(workspaceCounter)
        .where(eq(workspaceCounter.workspaceId, sync.workspaceId));
      if (!counter || counter.lastSeq <= sync.changeSeq) return;
      const rows = await tx
        .select({ seq: change.seq, entity: change.entity, entityId: change.entityId })
        .from(change)
        .where(
          and(
            eq(change.workspaceId, sync.workspaceId),
            gt(change.seq, sync.changeSeq),
            lte(change.seq, counter.lastSeq),
            inArray(change.entity, ['issue', 'comment', 'activity_event']),
          ),
        )
        .orderBy(asc(change.seq))
        .limit(CHANGES_PER_RUN);
      const seq = rows.length < CHANGES_PER_RUN ? counter.lastSeq : (rows.at(-1)?.seq ?? counter.lastSeq);
      await tx.update(githubSync).set({ changeSeq: seq }).where(eq(githubSync.id, sync.id));

      const mine = and(eq(githubSyncedIssue.syncId, sync.id), eq(githubSyncedIssue.unlinked, false));
      // Part of the log is gone: every mapped issue is looked at.
      if (counter.expiredSeq > sync.changeSeq) {
        await tx.update(githubSyncedIssue).set({ dirtyAt: sql`now()` }).where(mine);
      }
      const ids = (entity: string) => [...new Set(rows.filter((r) => r.entity === entity).map((r) => r.entityId))];
      const changed = new Set(ids('issue'));
      const events = ids('activity_event');
      if (events.length > 0) {
        const found = await tx
          .select({ issueId: activityEvent.issueId })
          .from(activityEvent)
          .where(inArray(activityEvent.id, events));
        for (const row of found) changed.add(row.issueId);
      }
      const comments = ids('comment');
      if (comments.length > 0) {
        const found = await tx.select({ issueId: comment.issueId }).from(comment).where(inArray(comment.id, comments));
        for (const row of found) changed.add(row.issueId);
      }
      if (changed.size === 0) return;
      const issueIds = [...changed];
      await tx
        .update(githubSyncedIssue)
        .set({ dirtyAt: sql`now()`, attempts: 0 })
        .where(and(mine, inArray(githubSyncedIssue.issueId, issueIds)));

      // New ones: made in this project (its first alias says where), after the sync began, not known to any sync.
      const made = await tx
        .select({ id: issue.id })
        .from(issue)
        .where(
          and(
            inArray(issue.id, issueIds),
            eq(issue.projectId, sync.projectId),
            isNull(issue.deletedAt),
            sql`${issue.createdAt} >= ${sync.localSince}`,
            // One brought from GitHub was written there, also once the sync that brought it is gone.
            sql`not exists (select 1 from ${activityEvent} where ${activityEvent.issueId} = ${issue.id}
              and ${activityEvent.kind} = 'issue_created' and ${activityEvent.data} ->> 'via' = 'github')`,
            sql`not exists (select 1 from ${githubSyncedIssue} where ${githubSyncedIssue.issueId} = ${issue.id})`,
            // Nor one an import brought from another system: it was made there, and may well be a GitHub issue already.
            sql`not exists (select 1 from ${issueImportLink} where ${issueImportLink.issueId} = ${issue.id})`,
            // Never in another project: what was written there was written for its readers.
            sql`(select count(*) from ${issueAlias} where ${issueAlias.issueId} = ${issue.id}) = 1`,
          ),
        )
        .orderBy(asc(issue.id));
      if (made.length > 0) {
        await tx
          .insert(githubSyncedIssue)
          .values(made.map((row) => ({ syncId: sync.id, issueId: row.id, dirtyAt: sql`now()` })))
          .onConflictDoNothing();
      }
    });
  }

  /** Asks GitHub what changed since the last time, for deliveries that were lost: GitHub sends none again by itself. */
  private async sweep({ app, key, sync }: SyncContext): Promise<GithubSyncRow> {
    const started = new Date();
    const token = await this.github.installationToken(key, sync.installationId, sync.repositoryId);
    const since = encodeURIComponent(new Date(sync.sweptAt.getTime() - 2 * 60_000).toISOString());
    const base = `/repos/${sync.repository}`;
    const found = await this.github.request('GET', base, { schema: repositorySchema, token });
    if (found.has_issues === false) throw new RepositoryUnavailable('Issues are turned off in the repository');
    const issues = await this.github.list(`${base}/issues?state=all&sort=updated&direction=asc&since=${since}`, {
      schema: issueSchema.array(),
      token,
    });
    for (const item of issues) {
      if (item.pull_request !== undefined) continue;
      await markGithubIssue(this.database.db, sync, { number: item.number, createdAt: item.created_at });
    }
    const comments = await this.github.list(`${base}/issues/comments?sort=updated&direction=asc&since=${since}`, {
      schema: commentSchema.array(),
      token,
    });
    const numbers = [...new Set(comments.map((c) => Number(c.issue_url?.split('/').at(-1))).filter((n) => n > 0))];
    if (numbers.length > 0) {
      await this.database.db
        .update(githubSyncedIssue)
        .set({ dirtyAt: sql`now()` })
        .where(and(eq(githubSyncedIssue.syncId, sync.id), inArray(githubSyncedIssue.number, numbers)));
    }
    const [swept] = await this.database.db
      .update(githubSync)
      .set({ sweptAt: started, repository: found.full_name, repositoryPrivate: found.private })
      .where(eq(githubSync.id, sync.id))
      .returning();
    this.logger.debug(`github app ${app.appId}: swept sync ${sync.id}`);
    return swept ?? sync;
  }

  private report(what: string, error: unknown): void {
    // A GitHub error holds no body and no token; anything else is a bug and goes to error tracking.
    if (error instanceof GithubError) {
      this.logger.warn(`${what}: ${error.message}`);
      return;
    }
    this.logger.error(`${what} failed`, error instanceof Error ? error.stack : undefined);
    captureError(error);
  }
}
