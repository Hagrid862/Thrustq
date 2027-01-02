import { Inject, Injectable, Logger } from '@nestjs/common';
import type { GitChecksState, GitReviewState } from '@thrustq/shared';
import { and, asc, eq, inArray, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config/config.js';
import { Database, type Transaction } from '../database/database.js';
import {
  githubLinkback,
  githubPullRequest,
  issue,
  issueAlias,
  issueGitLink,
  project,
  team,
  workspace,
} from '../database/schema.js';
import { changes } from '../sync/change-writer.js';
import { recordNotifications } from '../sync/handlers/notify.js';
import { notifyPullRequestResult } from '../sync/handlers/notify-pull-request.js';
import {
  checkRunsSchema,
  combinedStatusSchema,
  commentSchema,
  createdCommentSchema,
  repositorySchema,
  reviewSchema,
} from './github-api.js';
import type { GithubAppRow } from './github-app.service.js';
import { type AppKey, GithubClient, GithubError } from './github-client.js';
import { LEASE } from './github-lease.js';
import { isPrivatePlace } from './github-sync-pause.js';

type LinkbackRow = typeof githubLinkback.$inferSelect;
type PullRequestRow = typeof githubPullRequest.$inferSelect;

const PER_RUN = 20;
const MAX_ATTEMPTS = 8;
export const LINKBACK_MARKER = '<!-- thrustq:linkback -->';
const FAILED = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure']);
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/** What a pull request's check runs and commit statuses add up to, or `null` when there is none. */
export function checksState(
  runs: readonly { status: string; conclusion?: string | null }[],
  combined: { state: string; total_count: number },
): GitChecksState | null {
  const statuses = combined.total_count > 0 ? combined.state : null;
  if (statuses === 'failure' || statuses === 'error' || runs.some((r) => FAILED.has(r.conclusion ?? ''))) {
    return 'failure';
  }
  if (statuses === 'pending' || runs.some((r) => r.status !== 'completed')) return 'pending';
  return statuses !== null || runs.length > 0 ? 'success' : null;
}

/**
 * The review state: each reviewer's last verdict counts, a comment takes none back, and changes asked for outweigh an
 * approval. Someone outside the repository has no say on a public one.
 */
export function reviewState(
  reviews: readonly { user: { id: number } | null; state: string; author_association?: string }[],
  repositoryPrivate: boolean,
): GitReviewState | null {
  const last = new Map<number, string>();
  for (const review of reviews) {
    if (!review.user || review.state === 'COMMENTED' || review.state === 'PENDING') continue;
    if (!repositoryPrivate && !TRUSTED.has(review.author_association ?? '')) continue;
    last.set(review.user.id, review.state);
  }
  const verdicts = new Set(last.values());
  if (verdicts.has('CHANGES_REQUESTED')) return 'changes_requested';
  return verdicts.has('APPROVED') ? 'approved' : null;
}

/** The app's comment on pull requests and commits, and the checks and reviews issues show. */
@Injectable()
export class GithubPullRequests {
  private readonly logger = new Logger(GithubPullRequests.name);
  private readonly appUrl: string;

  constructor(
    private readonly database: Database,
    private readonly github: GithubClient,
    @Inject(CONFIG) config: Config,
  ) {
    this.appUrl = config.PUBLIC_APP_URL;
  }

  async linkbacks(app: GithubAppRow, key: AppKey, signal?: AbortSignal): Promise<void> {
    const due = await this.database.db
      .select()
      .from(githubLinkback)
      .where(and(eq(githubLinkback.appId, app.id), lte(githubLinkback.dirtyAt, sql`now()`)))
      .orderBy(asc(githubLinkback.dirtyAt), asc(githubLinkback.id))
      .limit(PER_RUN);
    for (const row of due) {
      if (signal?.aborted) return;
      const [taken] = await this.database.db
        .update(githubLinkback)
        .set({ dirtyAt: LEASE })
        .where(eq(githubLinkback.id, row.id))
        .returning({ lease: sql<string>`${githubLinkback.dirtyAt}::text` });
      if (!taken) continue;
      try {
        if (app.linkComments) await this.linkback(app, key, row);
        await this.database.db
          .update(githubLinkback)
          .set({ dirtyAt: sql`nullif(${githubLinkback.dirtyAt}, ${taken.lease}::timestamptz)` })
          .where(eq(githubLinkback.id, row.id));
      } catch (error) {
        const until = this.failed(app, error);
        const attempts = row.attempts + 1;
        await this.database.db
          .update(githubLinkback)
          .set({ attempts, dirtyAt: until ?? (attempts >= MAX_ATTEMPTS ? null : later(attempts)) })
          .where(and(eq(githubLinkback.id, row.id), sql`${githubLinkback.dirtyAt} = ${taken.lease}::timestamptz`));
        if (until) return;
      }
    }
  }

  private async linkback(app: GithubAppRow, key: AppKey, row: LinkbackRow): Promise<void> {
    const token = await this.github.installationToken(key, row.installationId, row.repository);
    const base = `/repos/${row.repository}`;
    // Read now: a repository made public since the delivery must not be told a title.
    const repository = await this.github.request('GET', base, { schema: repositorySchema, token });
    const body = await this.body({ ...row, repositoryPrivate: repository.private });
    if (body === null || body === row.body) return;
    const own = row.kind === 'commit' ? `${base}/comments` : `${base}/issues/comments`;
    const list = row.kind === 'commit' ? `${base}/commits/${row.ref}/comments` : `${base}/issues/${row.ref}/comments`;
    // A run that died after GitHub took the comment left no id here.
    const id =
      row.commentId ??
      (await this.github.list(list, { schema: commentSchema.array(), token }, 3)).find((c) =>
        c.performed_via_github_app?.id !== undefined
          ? c.performed_via_github_app.id === app.appId && c.body?.includes(LINKBACK_MARKER)
          : c.user?.login === `${app.slug}[bot]` && c.body?.includes(LINKBACK_MARKER),
      )?.id;
    const answer = await this.github.request(id ? 'PATCH' : 'POST', id ? `${own}/${id}` : list, {
      schema: createdCommentSchema,
      token,
      body: { body },
    });
    await this.database.db
      .update(githubLinkback)
      .set({ commentId: answer.id, body, attempts: 0 })
      .where(eq(githubLinkback.id, row.id));
  }

  /**
   * The comment's text, or `null` when there is nothing to write. A title is shown only where anyone who reads the
   * comment may know it: a private repository, and an issue of a public project of a public team.
   */
  private async body(row: LinkbackRow): Promise<string | null> {
    const links = await this.database.db
      .selectDistinct({
        // An issue that moved has an earlier ID, which is what was typed: its new one says where it went.
        moved: sql<boolean>`(select count(*) > 1 from ${issueAlias} where ${issueAlias.issueId} = ${issue.id})`,
        prefix: project.prefix,
        number: issue.number,
        title: issue.title,
        projectAccess: project.access,
        teamAccess: team.access,
        slug: workspace.slug,
      })
      .from(issueGitLink)
      .innerJoin(issue, eq(issue.id, issueGitLink.issueId))
      .innerJoin(project, eq(project.id, issue.projectId))
      .innerJoin(team, eq(team.id, project.teamId))
      .innerJoin(workspace, eq(workspace.id, issueGitLink.workspaceId))
      .where(
        and(
          eq(issueGitLink.workspaceId, row.workspaceId),
          eq(issueGitLink.repository, row.repository),
          eq(issueGitLink.kind, row.kind),
          row.kind === 'commit' ? eq(issueGitLink.sha, row.ref) : eq(issueGitLink.number, Number(row.ref)),
          sql`${issue.deletedAt} is null`,
        ),
      )
      .orderBy(asc(project.prefix), asc(issue.number));
    const named = links.filter((link) => !(link.moved && isPrivatePlace(link)));
    if (named.length === 0) {
      return row.commentId === null ? null : `No Thrustq issue is linked here any more.\n\n${LINKBACK_MARKER}`;
    }
    const lines = named.map((link) => {
      const name = `${link.prefix}-${link.number}`;
      const shown = row.repositoryPrivate && !isPrivatePlace(link);
      const title = shown ? ` ${link.title.replace(/[\\`*_[\]<>#~|]/g, '\\$&').replaceAll('@', '@\u200b')}` : '';
      return `- [${name}](${this.appUrl}/${link.slug}/issue/${name})${title}`;
    });
    return `Linked in Thrustq:\n\n${lines.join('\n')}\n\n${LINKBACK_MARKER}`;
  }

  async statuses(app: GithubAppRow, key: AppKey, signal?: AbortSignal): Promise<void> {
    const due = await this.database.db
      .select()
      .from(githubPullRequest)
      .where(
        and(
          eq(githubPullRequest.workspaceId, app.workspaceId),
          lte(githubPullRequest.statusDirtyAt, sql`now()`),
          isNotNull(githubPullRequest.installationId),
          isNotNull(githubPullRequest.headSha),
        ),
      )
      .orderBy(asc(githubPullRequest.statusDirtyAt), asc(githubPullRequest.id))
      .limit(PER_RUN);
    for (const row of due) {
      if (signal?.aborted) return;
      const [taken] = await this.database.db
        .update(githubPullRequest)
        .set({ statusDirtyAt: LEASE })
        .where(eq(githubPullRequest.id, row.id))
        .returning({ lease: sql<string>`${githubPullRequest.statusDirtyAt}::text` });
      if (!taken) continue;
      try {
        await this.status(key, row);
        await this.database.db
          .update(githubPullRequest)
          .set({ statusDirtyAt: sql`nullif(${githubPullRequest.statusDirtyAt}, ${taken.lease}::timestamptz)` })
          .where(eq(githubPullRequest.id, row.id));
      } catch (error) {
        const until = this.failed(app, error);
        const attempts = row.statusAttempts + 1;
        await this.database.db
          .update(githubPullRequest)
          .set({
            statusAttempts: attempts,
            statusDirtyAt: until ?? (attempts >= MAX_ATTEMPTS ? null : later(attempts)),
          })
          .where(
            and(
              eq(githubPullRequest.id, row.id),
              sql`${githubPullRequest.statusDirtyAt} = ${taken.lease}::timestamptz`,
            ),
          );
        if (until) return;
      }
    }
  }

  private async status(key: AppKey, row: PullRequestRow): Promise<void> {
    const linked = and(
      eq(issueGitLink.workspaceId, row.workspaceId),
      eq(issueGitLink.repository, row.repository),
      eq(issueGitLink.kind, 'pull_request'),
      eq(issueGitLink.number, row.number),
    );
    const [any] = await this.database.db.select({ id: issueGitLink.id }).from(issueGitLink).where(linked).limit(1);
    if (!any) return;
    const token = await this.github.installationToken(key, row.installationId as number, row.repository);
    const base = `/repos/${row.repository}`;
    const [runs, combined, reviews] = await Promise.all([
      this.github.request('GET', `${base}/commits/${row.headSha}/check-runs?per_page=100`, {
        schema: checkRunsSchema,
        token,
      }),
      this.github.request('GET', `${base}/commits/${row.headSha}/status`, { schema: combinedStatusSchema, token }),
      this.github.list(`${base}/pulls/${row.number}/reviews`, { schema: reviewSchema.array(), token }),
    ]);
    const repository = await this.github.request('GET', base, { schema: repositorySchema, token });
    const checks = checksState(runs.check_runs, combined);
    const review = reviewState(reviews, repository.private);
    await this.database.transaction(async (tx) => {
      // The rows a delivery about this pull request locks, in its order: the pull request, then the issues by id.
      const [current] = await tx.select().from(githubPullRequest).where(eq(githubPullRequest.id, row.id)).for('update');
      if (!current) return;
      await tx
        .select({ id: issue.id })
        .from(issue)
        .where(inArray(issue.id, tx.select({ id: issueGitLink.issueId }).from(issueGitLink).where(linked)))
        .orderBy(asc(issue.id))
        .for('update');
      const updated = await tx
        .update(issueGitLink)
        .set({ checks, review })
        .where(
          and(
            linked,
            sql`(${issueGitLink.checks}, ${issueGitLink.review}) is distinct from (${checks}::text, ${review}::text)`,
          ),
        )
        .returning({ id: issueGitLink.id });
      // A failure of a commit that has been replaced since is no news.
      const failed = checks === 'failure' && current.headSha === row.headSha;
      const told = failed ? await this.tellFailed(tx, current) : [];
      await changes.upsert(
        tx,
        'issue_git_link',
        updated.map((link) => link.id),
      );
      await recordNotifications(tx, told);
    });
  }

  /**
   * Tells the followers of each issue the open pull request closes or fixes that its checks failed, once for a commit.
   * Answers the ids of the notifications, to be recorded.
   */
  private async tellFailed(tx: Transaction, pullRequest: PullRequestRow): Promise<string[]> {
    const { workspaceId, repository, number, headSha } = pullRequest;
    const targets = await tx
      .select({ issueId: issue.id, projectId: issue.projectId, title: issueGitLink.title })
      .from(issueGitLink)
      .innerJoin(issue, eq(issue.id, issueGitLink.issueId))
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(
        and(
          eq(issueGitLink.workspaceId, workspaceId),
          eq(issueGitLink.repository, repository),
          eq(issueGitLink.kind, 'pull_request'),
          eq(issueGitLink.number, number),
          ne(issueGitLink.relation, 'related'),
          inArray(issueGitLink.state, ['draft', 'open', 'in_review']),
          isNull(issue.deletedAt),
          isNull(project.archivedAt),
        ),
      )
      .orderBy(asc(issue.id));
    const told: string[] = [];
    for (const target of targets) {
      told.push(
        ...(await notifyPullRequestResult(tx, {
          ...target,
          workspaceId,
          repository,
          number,
          result: 'checks_failed',
          key: `checks:${repository}#${number}:${headSha}`,
        })),
      );
    }
    return told;
  }

  /** Logs a failure, and answers when to try again if GitHub said. */
  private failed(app: GithubAppRow, error: unknown): Date | null {
    if (!(error instanceof GithubError)) throw error;
    this.logger.warn(`github app ${app.appId}: ${error.message}`);
    return error.retryAt;
  }
}

const later = (attempts: number) => sql`now() + make_interval(mins => ${Math.min(2 ** attempts, 60)}::int)`;
