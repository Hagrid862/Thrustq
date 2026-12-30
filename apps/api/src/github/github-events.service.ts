import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_GIT_AUTOMATION,
  type GitAutomation,
  type GitAutomationEvent,
  type GitLinkRelation,
  type GitLinkState,
  type GitStatusRule,
  gitStatusFor,
  type IssueStatus,
  isClosedStatus,
  isDroppedStatus,
  type PullRequestResult,
} from '@thrustq/shared';
import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { CLOCK, type Clock } from '../common/clock.js';
import { CONFIG, type Config } from '../config/config.js';
import { Database, isAnyUuid, type Transaction } from '../database/database.js';
import {
  githubPullRequest,
  type IssueGitLink,
  issue,
  issueAlias,
  issueGitLink,
  project,
  teamGitAutomation,
  workspace,
} from '../database/schema.js';
import { changes } from '../sync/change-writer.js';
import { writeActivity } from '../sync/handlers/activity.js';
import { cycleToJoin } from '../sync/handlers/cycle-layout.js';
import { recordNotifications } from '../sync/handlers/notify.js';
import { notifyPullRequestResult } from '../sync/handlers/notify-pull-request.js';
import { statusChangeDetails } from '../sync/handlers/status.js';
import { type PullRequestEvent, type PushEvent, type PushedCommit, pushedCommitSchema } from './github-payload.js';
import { isFromOutside } from './github-trust.js';
import { hasOpenPullRequest, issueStage, linksAtStage } from './issue-stage.js';
import { commitReferences, pullRequestReferences, type References } from './link-parser.js';

/** Who a delivery belongs to. Everything it reads and writes is of this workspace. */
export interface Delivery {
  readonly workspaceId: string;
  /** The owner who answers for the integration: the actor of the Activity entries. */
  readonly actorId: string;
  readonly linkCommits: boolean;
  /** Who sent it: the name the Activity entries read as. */
  readonly via: 'github' | 'gitlab';
}

/** The most commits of one push that are read, the newest ones. */
const MAX_COMMITS = 500;
/** The most issues one delivery touches. */
const MAX_ISSUES = 100;
/** The most commit links one push makes or looks at, so its transaction stays short. */
const MAX_COMMIT_LINKS = 500;

const STRENGTH: Record<GitLinkRelation, number> = { closes: 3, contributes: 2, related: 1 };

interface TargetIssue {
  readonly id: string;
  readonly projectId: string;
  status: IssueStatus;
  cycleId: string | null;
  archivedAt: Date | null;
}

/** What a delivery wrote, recorded in the change log once every row is written. */
interface Written {
  readonly links: string[];
  readonly removed: IssueGitLink[];
  readonly issues: string[];
  readonly events: string[];
}

const nothingWritten = (): Written => ({ links: [], removed: [], issues: [], events: [] });

/** What the link of a pull request or a commit shows, besides which issue it is on. */
type LinkValues = Pick<IssueGitLink, 'relation' | 'title' | 'url' | 'state' | 'author' | 'branch'>;

/**
 * Applies a delivery whose signature is already checked: links pull requests and commits to the workspace's issues and
 * moves their status. One transaction a delivery. Lock order: the pull request's row, the issues in id order, then the
 * change writer's counter.
 *
 * An ID resolves only among the projects of the integration's workspace, so no payload reaches another one. Issues of
 * archived projects are read-only and left alone.
 */
@Injectable()
export class GithubEvents {
  private readonly appUrl: string;

  constructor(
    private readonly database: Database,
    @Inject(CONFIG) config: Config,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {
    this.appUrl = config.PUBLIC_APP_URL;
  }

  async pullRequest(delivery: Delivery, event: PullRequestEvent, reviewSubmitted: boolean): Promise<void> {
    const pr = event.pull_request;
    const repository = event.repository.full_name;
    const merged = pr.merged ?? Boolean(pr.merged_at);
    // What someone outside the repository opens counts once somebody of it merges it, and as it read then: its author
    // can still edit it afterwards.
    const outside = isFromOutside(event);
    if (outside && merged && event.action !== 'closed') return;
    await this.database.transaction(async (tx) => {
      // The row every delivery about this pull request locks, so they apply one at a time.
      const [seen] = await tx
        .insert(githubPullRequest)
        .values({ workspaceId: delivery.workspaceId, repository, number: pr.number })
        .onConflictDoUpdate({
          target: [githubPullRequest.workspaceId, githubPullRequest.repository, githubPullRequest.number],
          set: { number: pr.number },
        })
        .returning();
      if (!seen) throw new Error('The pull request row was not written');
      const updatedAt = new Date(pr.updated_at);
      // A delivery that arrives late, or is sent again, must not take the pull request back to where it was.
      // Times are to the second, so a merge and a review can carry the same one, in either order.
      if ((seen.externalUpdatedAt && seen.externalUpdatedAt > updatedAt) || (seen.merged && !merged)) return;
      const asked = (pr.requested_reviewers?.length ?? 0) > 0 || (pr.requested_teams?.length ?? 0) > 0;
      const removed = event.action === 'review_request_removed' && !asked;
      const reviewRequested =
        !pr.draft &&
        !removed &&
        (seen.reviewRequested || asked || reviewSubmitted || event.action === 'review_requested');
      await tx
        .update(githubPullRequest)
        .set({ reviewRequested, externalUpdatedAt: updatedAt, merged, baseRef: pr.base.ref })
        .where(eq(githubPullRequest.id, seen.id));

      let state: GitLinkState;
      if (pr.state === 'closed') state = merged ? 'merged' : 'closed';
      else if (pr.draft) state = 'draft';
      else state = reviewRequested ? 'in_review' : 'open';

      // Not merged and from outside: it names nothing, whatever it says.
      const named =
        outside && !merged
          ? new Map<string, GitLinkRelation>()
          : await this.resolve(
              tx,
              delivery.workspaceId,
              pullRequestReferences(
                { title: pr.title, body: pr.body ?? '', branch: pr.head.ref },
                { issueUrlBase: await this.issueUrlBase(tx, delivery.workspaceId) },
              ),
            );
      const thisPullRequest = and(
        eq(issueGitLink.workspaceId, delivery.workspaceId),
        eq(issueGitLink.repository, repository),
        eq(issueGitLink.number, pr.number),
      );
      const linked = await tx.select({ issueId: issueGitLink.issueId }).from(issueGitLink).where(thisPullRequest);
      const targets = await this.lockIssues(tx, [...named.keys(), ...linked.map((row) => row.issueId)]);

      const written = nothingWritten();
      const result = resultOf(event, repository, merged, reviewSubmitted);
      const told: string[] = [];
      for (const target of targets) {
        const links = await this.pullRequestsOf(tx, target.id);
        const current = links.find((link) => link.repository === repository && link.number === pr.number);
        const before = issueStage(links);
        const others = links.filter((link) => link !== current);
        const relation = named.get(target.id);
        let after: GitAutomationEvent | null;
        let own: LinkValues | undefined;
        if (relation) {
          const values: LinkValues = {
            relation,
            title: pr.title,
            url: pr.html_url,
            state,
            // GitLab names the author only in the author's own events: what an earlier one said stays.
            author: pr.user?.login ?? current?.author ?? null,
            branch: pr.head.ref,
          };
          await this.writeLink(tx, current, written, {
            ...values,
            workspaceId: delivery.workspaceId,
            issueId: target.id,
            kind: 'pull_request',
            repository,
            number: pr.number,
          });
          own = values;
          after = issueStage([...others, values]);
          // A pull request that only mentions the issue says nothing about its work.
          if (result && relation !== 'related') {
            told.push(
              ...(await notifyPullRequestResult(tx, {
                ...result,
                workspaceId: delivery.workspaceId,
                issueId: target.id,
                projectId: target.projectId,
                repository,
                number: pr.number,
                title: pr.title,
              })),
            );
          }
        } else if (current) {
          written.removed.push(...(await tx.delete(issueGitLink).where(eq(issueGitLink.id, current.id)).returning()));
          after = issueStage(others);
        } else {
          continue;
        }
        // Only a change of stage moves the issue, so a status a person chose stays until the pull requests move on.
        if (after && after !== before) {
          const rules = await this.automationOf(tx, target.projectId);
          // The branch rule is that of the pull request that puts the issue there: this one, when it is one of them.
          const base =
            own && linksAtStage([own], after).length > 0
              ? pr.base.ref
              : await this.baseOf(tx, delivery.workspaceId, linksAtStage(others, after));
          await this.setStatus(tx, delivery, target, gitStatusFor(rules, after, base), written);
        }
      }
      await this.record(tx, written);
      await recordNotifications(tx, told);
    });
  }

  /**
   * A push links the commits whose message names an issue with a magic word. A commit that reaches the default branch,
   * or a branch with a rule for merges, finishes the issues it closes; one on another branch starts the issues that
   * have not started.
   */
  async push(delivery: Delivery, event: PushEvent): Promise<void> {
    if (!delivery.linkCommits || event.deleted || !event.ref.startsWith('refs/heads/')) return;
    const branch = event.ref.slice('refs/heads/'.length);
    const repository = event.repository.full_name;
    const onDefault = branch === event.repository.default_branch;
    // Pushed oldest first: the newest matter most, the head of the branch among them.
    const commits = (event.commits ?? []).slice(-MAX_COMMITS).flatMap((value) => {
      const parsed = pushedCommitSchema.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    });
    await this.database.transaction(async (tx) => {
      const options = { issueUrlBase: await this.issueUrlBase(tx, delivery.workspaceId) };
      const read = commits.map((commit) => ({ commit, references: commitReferences(commit.message, options) }));
      const newestFirst = read.toReversed();
      const ids = await this.idsOf(
        tx,
        delivery.workspaceId,
        newestFirst.flatMap(({ references }) => keysOf(references)),
      );
      // The commits of each issue, in the order they were pushed.
      const byIssue = new Map<string, { commit: PushedCommit; relation: GitLinkRelation }[]>();
      let room = MAX_COMMIT_LINKS;
      for (const { commit, references } of newestFirst) {
        for (const [issueId, relation] of relationsOf(references, ids)) {
          if (room === 0) break;
          room -= 1;
          byIssue.set(issueId, [{ commit, relation }, ...(byIssue.get(issueId) ?? [])]);
        }
      }
      const targets = await this.lockIssues(tx, [...byIssue.keys()]);

      const written = nothingWritten();
      for (const target of targets) {
        const rules = await this.automationOf(tx, target.projectId);
        // A branch with a status of its own for merges is reached by a push to it, as the default branch is.
        const reached = onDefault || gitStatusFor({ ...rules, merged: 'none' }, 'merged', branch) !== 'none';
        let finished = false;
        let started = false;
        for (const { commit, relation } of byIssue.get(target.id) ?? []) {
          const [current] = await tx
            .select()
            .from(issueGitLink)
            .where(
              and(
                eq(issueGitLink.issueId, target.id),
                eq(issueGitLink.repository, repository),
                eq(issueGitLink.sha, commit.id.toLowerCase()),
              ),
            );
          // A commit on the default branch stays there, whatever branch it is pushed to afterwards.
          if (current?.state === 'merged') continue;
          await this.writeLink(tx, current, written, {
            workspaceId: delivery.workspaceId,
            issueId: target.id,
            kind: 'commit',
            repository,
            sha: commit.id.toLowerCase(),
            relation,
            title: commit.message.split('\n', 1)[0]?.slice(0, 500) ?? '',
            url: commit.url,
            state: onDefault ? 'merged' : 'pushed',
            author: commit.author?.username ?? commit.author?.name ?? null,
            branch,
          });
          if (relation === 'related') continue;
          const arrived = !current || onDefault || current.branch !== branch;
          if (arrived && reached && relation === 'closes') finished = true;
          else if (!current) started = true;
        }
        if (!finished && !started) continue;
        const pullRequests = await this.pullRequestsOf(tx, target.id);
        // With a pull request to be merged, the pull requests decide.
        if (finished && !hasOpenPullRequest(pullRequests)) {
          await this.setStatus(tx, delivery, target, gitStatusFor(rules, 'merged', branch), written);
        } else if (
          started &&
          issueStage(pullRequests) === null &&
          (target.status === 'backlog' || target.status === 'todo')
        ) {
          await this.setStatus(tx, delivery, target, gitStatusFor(rules, 'open', branch), written);
        }
      }
      await this.record(tx, written);
    });
  }

  private async issueUrlBase(tx: Transaction, workspaceId: string): Promise<string> {
    const [row] = await tx.select({ slug: workspace.slug }).from(workspace).where(eq(workspace.id, workspaceId));
    return `${this.appUrl}/${row?.slug ?? ''}/issue/`;
  }

  /** The issue of each ID (old IDs too) among the projects of the workspace. An ID that names nothing is left out. */
  private async idsOf(tx: Transaction, workspaceId: string, keys: readonly string[]): Promise<Map<string, string>> {
    const wanted = [...new Set(keys)].slice(0, MAX_ISSUES).map((key) => {
      const [prefix = '', number = '0'] = key.split('-');
      return { key, prefix, number: Number(number) };
    });
    if (wanted.length === 0) return new Map();
    const current = alias(project, 'current_project');
    const rows = await tx
      .select({ issueId: issue.id, prefix: project.prefix, number: issueAlias.number })
      .from(issueAlias)
      .innerJoin(project, eq(project.id, issueAlias.projectId))
      .innerJoin(issue, eq(issue.id, issueAlias.issueId))
      .innerJoin(current, eq(current.id, issue.projectId))
      .where(
        and(
          eq(project.workspaceId, workspaceId),
          eq(current.workspaceId, workspaceId),
          isNull(current.archivedAt),
          or(...wanted.map(({ prefix, number }) => and(eq(project.prefix, prefix), eq(issueAlias.number, number)))),
        ),
      );
    return new Map(rows.map((row) => [`${row.prefix}-${row.number}`, row.issueId]));
  }

  private async resolve(tx: Transaction, workspaceId: string, references: References) {
    return relationsOf(references, await this.idsOf(tx, workspaceId, keysOf(references)));
  }

  /** The issues, locked in id order. One in the trash or of an archived project is not there: nothing of it changes. */
  private async lockIssues(tx: Transaction, issueIds: readonly string[]): Promise<TargetIssue[]> {
    const ids = [...new Set(issueIds)];
    if (ids.length === 0) return [];
    const locked = await tx
      .select({ id: issue.id })
      .from(issue)
      .where(isAnyUuid(issue.id, ids))
      .orderBy(asc(issue.id))
      .for('update');
    // Read after the lock, so a move or a change of status that was ahead of this one is seen.
    return tx
      .select({
        id: issue.id,
        projectId: issue.projectId,
        status: issue.status,
        cycleId: issue.cycleId,
        archivedAt: issue.archivedAt,
      })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(
        and(
          isAnyUuid(
            issue.id,
            locked.map((row) => row.id),
          ),
          isNull(issue.deletedAt),
          isNull(project.archivedAt),
        ),
      )
      .orderBy(asc(issue.id));
  }

  private pullRequestsOf(tx: Transaction, issueId: string): Promise<IssueGitLink[]> {
    return tx
      .select()
      .from(issueGitLink)
      .where(and(eq(issueGitLink.issueId, issueId), eq(issueGitLink.kind, 'pull_request')));
  }

  /** The branch the newest of these pull requests merges into, or `null` when there is none. */
  private async baseOf(tx: Transaction, workspaceId: string, links: readonly IssueGitLink[]): Promise<string | null> {
    const [newest] = links.toSorted((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    if (!newest?.number) return null;
    const [row] = await tx
      .select({ baseRef: githubPullRequest.baseRef })
      .from(githubPullRequest)
      .where(
        and(
          eq(githubPullRequest.workspaceId, workspaceId),
          eq(githubPullRequest.repository, newest.repository),
          eq(githubPullRequest.number, newest.number),
        ),
      );
    return row?.baseRef ?? null;
  }

  /** Inserts the link or updates what changed of it. Nothing changed: nothing written, and no change for a client. */
  private async writeLink(
    tx: Transaction,
    current: IssueGitLink | undefined,
    written: Written,
    values: typeof issueGitLink.$inferInsert,
  ): Promise<void> {
    if (!current) {
      const [row] = await tx.insert(issueGitLink).values(values).onConflictDoNothing().returning({
        id: issueGitLink.id,
      });
      if (row) written.links.push(row.id);
      return;
    }
    const keys = ['relation', 'title', 'url', 'state', 'author', 'branch'] as const;
    if (keys.every((key) => current[key] === (values[key] ?? null))) return;
    const { relation, title, url, state, author, branch } = values;
    await tx
      .update(issueGitLink)
      .set({ relation, title, url, state, author, branch })
      .where(eq(issueGitLink.id, current.id));
    written.links.push(current.id);
  }

  /** The team's automation, for the team that owns the issue's project. */
  private async automationOf(tx: Transaction, projectId: string): Promise<GitAutomation> {
    const [row] = await tx
      .select({ rules: teamGitAutomation.rules })
      .from(project)
      .innerJoin(teamGitAutomation, eq(teamGitAutomation.teamId, project.teamId))
      .where(eq(project.id, projectId));
    return row?.rules ?? { ...DEFAULT_GIT_AUTOMATION, branchRules: [] };
  }

  /**
   * As `issue.set_status`, with `via` (`github` or `gitlab`) in the Activity entry so it doesn't read as the owner's own doing, and
   * without a notification: an automation is nobody's action (decision 51). A canceled issue stays canceled. A started
   * issue with no cycle joins the running one when the team adds them by itself (#705).
   */
  private async setStatus(
    tx: Transaction,
    delivery: Delivery,
    target: TargetIssue,
    status: GitStatusRule,
    written: Written,
  ): Promise<void> {
    if (status === 'none' || status === target.status || isDroppedStatus(target.status)) return;
    // An open status unarchives the issue, as `issue.set_status` does.
    const reopened = target.archivedAt !== null && !isClosedStatus(status);
    const now = this.clock.now();
    const joins =
      target.cycleId === null ? await cycleToJoin({ tx, now }, target.projectId, target.status, status) : null;
    const [before] = await tx.select({ statusId: issue.statusId }).from(issue).where(eq(issue.id, target.id));
    const [updated] = await tx
      .update(issue)
      .set({ status, ...(reopened && { archivedAt: null }), ...(joins && { cycleId: joins }) })
      .where(eq(issue.id, target.id))
      .returning({ statusId: issue.statusId });
    const details = await statusChangeDetails(
      tx,
      { status: target.status, statusId: before?.statusId ?? null },
      { status, statusId: updated?.statusId ?? null },
    );
    const context = { tx, actor: { userId: delivery.actorId, workspaceId: delivery.workspaceId } };
    if (reopened) {
      written.events.push(await writeActivity(context, target.id, 'unarchived', { via: 'github' }));
      target.archivedAt = null;
    }
    written.events.push(
      await writeActivity(context, target.id, 'status_changed', {
        from: target.status,
        to: status,
        ...details,
        via: delivery.via,
      }),
    );
    if (joins) {
      written.events.push(
        await writeActivity(context, target.id, 'cycle_changed', { from: null, to: joins, via: delivery.via }),
      );
      target.cycleId = joins;
    }
    written.issues.push(target.id);
    target.status = status;
  }

  private async record(tx: Transaction, written: Written): Promise<void> {
    if (written.issues.length > 0) await changes.upsert(tx, 'issue', written.issues);
    if (written.links.length > 0) await changes.upsert(tx, 'issue_git_link', written.links);
    if (written.removed.length > 0) await changes.delete(tx, 'issue_git_link', written.removed);
    if (written.events.length > 0) await changes.upsert(tx, 'activity_event', written.events);
  }
}

/**
 * What a delivery about a pull request tells the Inbox, if anything: it was merged or closed, or a review that counts
 * (`reviewSubmitted`) approved it or asked for changes. The key names the happening, not the delivery.
 */
function resultOf(
  event: PullRequestEvent,
  repository: string,
  merged: boolean,
  reviewSubmitted: boolean,
): { result: PullRequestResult; key: string } | null {
  const { pull_request: pr, review, action } = event;
  const of = `${repository}#${pr.number}`;
  if (reviewSubmitted) {
    const state = review?.state;
    if (state !== 'approved' && state !== 'changes_requested') return null;
    return { result: state, key: `review:${of}:${review?.id ?? `${review?.user?.login}:${pr.updated_at}`}` };
  }
  if (action !== 'closed') return null;
  // Merged happens once; closed again after a reopening is news again.
  return merged
    ? { result: 'merged', key: `merged:${of}` }
    : { result: 'closed', key: `closed:${of}:${pr.updated_at}` };
}

/** Every ID named, the skipped ones too: an issue with two IDs is skipped under either. */
const keysOf = (references: References) => [...references.links.keys(), ...references.skipped];

/** The issues the references name, each with its strongest relation. An issue with two IDs may be named twice. */
function relationsOf(references: References, ids: ReadonlyMap<string, string>): Map<string, GitLinkRelation> {
  const result = new Map<string, GitLinkRelation>();
  const skipped = new Set([...references.skipped].flatMap((key) => ids.get(key) ?? []));
  for (const [key, relation] of references.links) {
    const issueId = ids.get(key);
    if (!issueId || skipped.has(issueId)) continue;
    const current = result.get(issueId);
    if (!current || STRENGTH[relation] > STRENGTH[current]) result.set(issueId, relation);
  }
  return result;
}
