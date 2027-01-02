import { ForbiddenException, Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { ipRateLimitSubject } from '../common/client-ip.js';
import { Database } from '../database/database.js';
import { githubApp, githubLinkback, githubPullRequest, githubSync, issueGitLink } from '../database/schema.js';
import { type Delivery, GithubEvents } from '../github/github-events.service.js';
import { isPaused } from '../github/github-paused.js';
import { pullRequestEventSchema, pushEventSchema } from '../github/github-payload.js';
import { verifyGithubSignature } from '../github/github-signature.js';
import { isTrusted } from '../github/github-trust.js';
import { GITHUB_FAILURE_LIMIT } from '../github/github-webhook.service.js';
import { PermissionService } from '../permission/permission.service.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { WEBHOOK_SECRET_KEY } from '../webhook/webhook-secret.js';
import type { GithubAppRow } from './github-app.service.js';
import {
  checkSuiteEventSchema,
  commonSchema,
  type InstalledRepository,
  installationCreatedEventSchema,
  installationRepositoriesEventSchema,
  issueEventSchema,
  pullRequestHeadSchema,
  pushShasSchema,
  statusEventSchema,
} from './github-app-payload.js';
import { decryptAppSecret } from './github-app-secrets.js';
import { markGithubIssue } from './github-issue-marks.js';
import { SWEEP_DUE } from './github-lease.js';

/**
 * Signed deliveries one app may send. Far above a repository webhook's: one app serves every repository, and GitHub
 * sends nothing again after a `429`.
 */
export const GITHUB_APP_DELIVERY_LIMIT: RateLimit = { name: 'github_app_delivery', limit: 5000, windowSeconds: 60 };

/** The most commits of one push that are looked up. */
const MAX_COMMITS = 500;

export interface GithubAppRequest {
  readonly workspaceId: string;
  /** The bytes as received: the signature is over them. */
  readonly body: Buffer;
  readonly signature: string | undefined;
  readonly event: string | undefined;
  readonly ip: string | undefined;
}

type Common = z.output<typeof commonSchema>;
type Repository = NonNullable<Common['repository']>;

/**
 * What the app's webhook does (docs/architecture/github-app.md). Pull requests and pushes link issues and move their
 * status as the repository webhook does. Everything else only marks what may have changed, and the job asks GitHub.
 */
@Injectable()
export class GithubAppWebhookService {
  private readonly logger = new Logger(GithubAppWebhookService.name);

  constructor(
    private readonly database: Database,
    private readonly limiter: RateLimiter,
    private readonly events: GithubEvents,
    private readonly permissions: PermissionService,
    @Inject(WEBHOOK_SECRET_KEY) private readonly key: Buffer,
  ) {}

  async receive(request: GithubAppRequest): Promise<{ status: 'ok' }> {
    const app = await this.verify(request);
    let payload: unknown;
    try {
      payload = JSON.parse(request.body.toString('utf8'));
    } catch {
      return { status: 'ok' };
    }
    const common = commonSchema.safeParse(payload);
    if (!common.success) return { status: 'ok' };
    const { repository, installation, action } = common.data;
    if (repository) await this.seen(app, repository);
    switch (request.event) {
      case 'pull_request':
      case 'pull_request_review':
        await this.pullRequest(app, request.event, payload, common.data);
        break;
      case 'push':
        await this.push(app, payload, common.data);
        break;
      case 'issues':
      case 'issue_comment': {
        const parsed = issueEventSchema.safeParse(payload);
        if (parsed.success && repository && parsed.data.issue.pull_request === undefined) {
          await this.markIssue(app, repository, parsed.data.issue);
        }
        break;
      }
      case 'check_suite': {
        const parsed = checkSuiteEventSchema.safeParse(payload);
        if (parsed.success && repository) await this.markStatus(app, repository, parsed.data.check_suite.head_sha);
        break;
      }
      case 'status': {
        const parsed = statusEventSchema.safeParse(payload);
        if (parsed.success && repository) await this.markStatus(app, repository, parsed.data.sha);
        break;
      }
      case 'installation':
        if (installation) {
          // `created` is the app installed anew, under another id, and it names the repositories.
          const { repositories } = installationCreatedEventSchema.safeParse(payload).data ?? {};
          if (action === 'created' && repositories) await this.restored(app, installation.id, repositories);
          else await this.access(app, installation.id, null, action === 'deleted' || action === 'suspend');
        }
        break;
      case 'installation_repositories': {
        const parsed = installationRepositoriesEventSchema.safeParse(payload);
        if (parsed.success && installation) {
          const { repositories_removed: removed = [], repositories_added: added = [] } = parsed.data;
          if (removed.length > 0)
            await this.access(
              app,
              installation.id,
              removed.map((r) => r.id),
              true,
            );
          await this.restored(app, installation.id, added);
        }
        break;
      }
      // `ping`, `repository` (its name and visibility are read above) and every other event.
    }
    return { status: 'ok' };
  }

  /** Whose delivery this is, once its signature is checked. An unknown workspace and a wrong signature answer alike. */
  private async verify(request: GithubAppRequest): Promise<GithubAppRow> {
    const [row] = await this.database.db.select().from(githubApp).where(eq(githubApp.workspaceId, request.workspaceId));
    const secret = row
      ? decryptAppSecret(this.key, row.workspaceId, 'webhook_secret', row.webhookSecretEncrypted)
      : null;
    if (row && secret === null) this.logger.warn(`github app ${row.appId}: its webhook secret can not be read`);
    // Computed for an unknown app too, so the answer takes as long.
    const signed = verifyGithubSignature(secret ?? 'no secret', request.body, request.signature);
    if (!row || secret === null || !signed) {
      await this.limiter.enforce(GITHUB_FAILURE_LIMIT, ipRateLimitSubject(request.ip ?? 'unknown'));
      throw new UnauthorizedException('The signature does not match');
    }
    await this.limiter.enforce(GITHUB_APP_DELIVERY_LIMIT, row.id);
    if (await isPaused(this.permissions, this.database.db, row)) {
      throw new ForbiddenException(
        'The owner who connected the app is no longer an owner of the workspace. An owner has to take it over',
      );
    }
    await this.database.db
      .update(githubApp)
      .set({ lastDeliveryAt: sql`now()`, updatedAt: sql`${githubApp.updatedAt}` })
      .where(eq(githubApp.id, row.id));
    return row;
  }

  /** Keeps a synced repository's name and visibility as GitHub has them. */
  private async seen(app: GithubAppRow, repository: Repository): Promise<void> {
    await this.database.db
      .update(githubSync)
      .set({ repository: repository.full_name, repositoryPrivate: repository.private, updatedAt: sql`now()` })
      .where(
        and(
          eq(githubSync.appId, app.id),
          eq(githubSync.repositoryId, repository.id),
          or(
            sql`${githubSync.repository} <> ${repository.full_name}`,
            sql`${githubSync.repositoryPrivate} <> ${repository.private}`,
          ),
        ),
      );
  }

  private delivery(app: GithubAppRow): Delivery {
    return { workspaceId: app.workspaceId, actorId: app.createdBy, linkCommits: app.linkCommits, via: 'github' };
  }

  private async pullRequest(app: GithubAppRow, event: string, payload: unknown, common: Common): Promise<void> {
    const parsed = pullRequestEventSchema.safeParse(payload);
    if (!parsed.success) return this.unread(app, event);
    const { review, pull_request: pr } = parsed.data;
    const reviewed =
      event === 'pull_request_review' &&
      parsed.data.action === 'submitted' &&
      review?.user?.login !== pr.user?.login &&
      isTrusted(review?.author_association, parsed.data.repository);
    await this.events.pullRequest(this.delivery(app), parsed.data, reviewed);

    const { repository, installation } = common;
    const head = pullRequestHeadSchema.safeParse(payload);
    if (!repository || !installation || !head.success) return;
    const { number } = head.data.pull_request;
    await this.database.db
      .update(githubPullRequest)
      .set({
        installationId: installation.id,
        headSha: head.data.pull_request.head.sha,
        statusDirtyAt: sql`now()`,
        statusAttempts: 0,
      })
      .where(
        and(
          eq(githubPullRequest.workspaceId, app.workspaceId),
          eq(githubPullRequest.repository, repository.full_name),
          eq(githubPullRequest.number, number),
        ),
      );
    if (app.linkComments) await this.markLinkbacks(app, repository, installation.id, 'pull_request', [String(number)]);
  }

  private async push(app: GithubAppRow, payload: unknown, common: Common): Promise<void> {
    const parsed = pushEventSchema.safeParse(payload);
    if (!parsed.success) return this.unread(app, 'push');
    await this.events.push(this.delivery(app), parsed.data);
    const { repository, installation } = common;
    const shas = pushShasSchema.safeParse(payload);
    if (!app.linkComments || !repository || !installation || !shas.success) return;
    const commits = (shas.data.commits ?? []).slice(-MAX_COMMITS).map((c) => c.id);
    if (commits.length > 0) await this.markLinkbacks(app, repository, installation.id, 'commit', commits);
  }

  /** Marks the app's comment on each pull request or commit that now names an issue, or did before. */
  private async markLinkbacks(
    app: GithubAppRow,
    repository: Repository,
    installationId: number,
    kind: 'pull_request' | 'commit',
    refs: string[],
  ): Promise<void> {
    const db = this.database.db;
    const column = kind === 'commit' ? sql<string>`${issueGitLink.sha}` : sql<string>`${issueGitLink.number}::text`;
    const linked = await db
      .selectDistinct({ ref: column })
      .from(issueGitLink)
      .where(
        and(
          eq(issueGitLink.workspaceId, app.workspaceId),
          eq(issueGitLink.repository, repository.full_name),
          eq(issueGitLink.kind, kind),
          inArray(column, refs),
        ),
      );
    const values = linked.flatMap(({ ref }) =>
      ref === null
        ? []
        : [
            {
              workspaceId: app.workspaceId,
              appId: app.id,
              installationId,
              repository: repository.full_name,
              repositoryPrivate: repository.private,
              kind,
              ref,
              dirtyAt: sql`now()`,
            },
          ],
    );
    if (values.length > 0) {
      await db
        .insert(githubLinkback)
        .values(values)
        .onConflictDoUpdate({
          target: [githubLinkback.workspaceId, githubLinkback.repository, githubLinkback.kind, githubLinkback.ref],
          set: { dirtyAt: sql`now()`, attempts: 0, installationId, repositoryPrivate: repository.private },
        });
    }
    // One written before, for an issue that is no longer named, has to say so.
    await db
      .update(githubLinkback)
      .set({ dirtyAt: sql`now()`, attempts: 0 })
      .where(
        and(
          eq(githubLinkback.workspaceId, app.workspaceId),
          eq(githubLinkback.repository, repository.full_name),
          eq(githubLinkback.kind, kind),
          inArray(githubLinkback.ref, refs),
          isNull(githubLinkback.dirtyAt),
        ),
      );
  }

  private async markStatus(app: GithubAppRow, repository: Repository, sha: string): Promise<void> {
    await this.database.db
      .update(githubPullRequest)
      .set({ statusDirtyAt: sql`now()`, statusAttempts: 0 })
      .where(
        and(
          eq(githubPullRequest.workspaceId, app.workspaceId),
          eq(githubPullRequest.repository, repository.full_name),
          eq(githubPullRequest.headSha, sha),
        ),
      );
  }

  private async markIssue(
    app: GithubAppRow,
    repository: Repository,
    issue: { number: number; created_at: string },
  ): Promise<void> {
    const db = this.database.db;
    const [sync] = await db
      .select({ id: githubSync.id, createdAt: githubSync.createdAt })
      .from(githubSync)
      .where(and(eq(githubSync.appId, app.id), eq(githubSync.repositoryId, repository.id)));
    if (sync) await markGithubIssue(db, sync, { number: issue.number, createdAt: issue.created_at });
  }

  /** An installation holds these repositories (again): their syncs read them through it from now on. */
  private async restored(app: GithubAppRow, installationId: number, found: InstalledRepository[]): Promise<void> {
    for (const repository of found) {
      await this.database.db
        .update(githubSync)
        .set({
          installationId,
          lostAccess: false,
          // It may have been renamed or made public while it was away.
          ...(repository.full_name !== undefined && { repository: repository.full_name }),
          ...(repository.private !== undefined && { repositoryPrivate: repository.private }),
          sweptAt: SWEEP_DUE,
          updatedAt: sql`now()`,
        })
        .where(and(eq(githubSync.appId, app.id), eq(githubSync.repositoryId, repository.id)));
    }
  }

  /** The installation lost (or got back) its repositories, all of them or the ones named. */
  private async access(
    app: GithubAppRow,
    installationId: number,
    repositoryIds: number[] | null,
    lost: boolean,
  ): Promise<void> {
    await this.database.db
      .update(githubSync)
      .set({ lostAccess: lost, updatedAt: sql`now()`, ...(!lost && { sweptAt: SWEEP_DUE }) })
      .where(
        and(
          eq(githubSync.appId, app.id),
          eq(githubSync.installationId, installationId),
          repositoryIds ? inArray(githubSync.repositoryId, repositoryIds) : undefined,
        ),
      );
  }

  private unread(app: GithubAppRow, event: string): void {
    this.logger.warn(`github app ${app.appId}: a ${event} delivery could not be read`);
  }
}
