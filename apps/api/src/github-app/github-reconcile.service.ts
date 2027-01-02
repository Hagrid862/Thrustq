import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNotNull, isNull, ne, type SQL, sql } from 'drizzle-orm';
import { CLOCK, type Clock } from '../common/clock.js';
import { Database, type Transaction } from '../database/database.js';
import {
  comment,
  githubAccount,
  githubSync,
  githubSyncedComment,
  githubSyncedIssue,
  issue,
  issueAlias,
  issueGithub,
  issueImportLink,
  issueLabel,
  label,
  project,
  team,
  user,
} from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { changes } from '../sync/change-writer.js';
import { commentCreate, commentDelete, commentEdit, lockIssue } from '../sync/handlers/comment.js';
import {
  issueCreate,
  issueSetAssignee,
  issueSetDescription,
  issueSetStatus,
  issueSetTitle,
} from '../sync/handlers/issue.js';
import { issueAddLabel, issueRemoveLabel } from '../sync/handlers/issue-label.js';
import { type MutationContext, toRejection } from '../sync/mutation.js';
import {
  type ApiComment,
  type ApiIssue,
  commentSchema,
  createdCommentSchema,
  installationRepositoriesSchema,
  issueSchema,
} from './github-api.js';
import type { GithubAppRow } from './github-app.service.js';
import { type AppKey, GithubClient, GithubError } from './github-client.js';
import {
  fitsGithub,
  fromGithubText,
  fromGithubTitle,
  GITHUB_TITLE_MAX,
  type GithubSnapshot,
  type GithubStatus,
  githubStatusOf,
  hasMarker,
  type LocalSnapshot,
  labelKey,
  type Merge,
  marker,
  mergeIssue,
  statusFromGithub,
  stillKept,
  toGithubBody,
} from './github-merge.js';
import { syncPause } from './github-sync-pause.js';

export type GithubSyncRow = typeof githubSync.$inferSelect;
type SyncedIssueRow = typeof githubSyncedIssue.$inferSelect;
type CommentLink = typeof githubSyncedComment.$inferSelect;

export interface SyncContext {
  readonly app: GithubAppRow;
  readonly key: AppKey;
  readonly sync: GithubSyncRow;
}

/** The most issues and comments one sync brings over in an hour: a flood on GitHub does not flood the workspace. */
export const IMPORTED_ISSUES_PER_HOUR = 60;
export const IMPORTED_COMMENTS_PER_HOUR = 300;

/** The most pages of an issue's comments that are read. */
const COMMENT_PAGES = 5;

/** Who GitHub says may be believed on a public repository. Anyone else's issues stay on GitHub. */
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

async function newId(tx: Transaction): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`);
  return rows[0]?.id ?? '';
}

/** A sync over its hourly limit: the issue waits, it has not failed. */
export class ImportLimitReached extends Error {}

/** The sync's repository can't be worked with at all: what is marked waits, and nothing is unlinked or forgotten. */
export class RepositoryUnavailable extends Error {}

/** The repository has a new name, now recorded: what is marked goes under it in the next run. */
export class RepositoryRenamed extends Error {}

/** A GitHub user as the actor of a change here. */
interface Acting {
  readonly actor: Actor;
  readonly external: NonNullable<MutationContext['external']>;
}

interface Local {
  readonly row: typeof issue.$inferSelect;
  readonly snapshot: LocalSnapshot;
}

const statusOfIssue = (found: ApiIssue): GithubStatus => ({
  state: found.state,
  stateReason:
    found.state === 'open'
      ? null
      : found.state_reason === 'not_planned' || found.state_reason === 'duplicate'
        ? 'not_planned'
        : 'completed',
});

export const githubSnapshotOf = (found: ApiIssue): GithubSnapshot => ({
  title: fromGithubTitle(found.title),
  body: fromGithubText(found.body),
  ...statusOfIssue(found),
  labels: found.labels.map((l) => l.name),
  assignees: (found.assignees ?? []).map((a) => a.id),
});

const statusBody = (status: GithubStatus) =>
  status.state === 'open'
    ? { state: 'open', state_reason: 'reopened' }
    : { state: 'closed', state_reason: status.stateReason ?? 'completed' };

/** A name as GitHub shows it in a comment: no Markdown of its own, nobody pinged, and no email address. */
const shownName = (name: string | null | undefined) =>
  !name || /^\S+@\S+\.\S+$/.test(name)
    ? 'A member'
    : name.replace(/[\\`*_[\]<>#~|]/g, '\\$&').replaceAll('@', '@\u200b');

/**
 * Brings one GitHub issue and its Thrustq issue together (docs/architecture/github-app.md). GitHub is read and written
 * outside any transaction; Thrustq is written through the handlers a person's own changes go through, so Activity,
 * notifications, webhooks and the change log follow. Safe to run again after any failure.
 */
@Injectable()
export class GithubReconcile {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly github: GithubClient,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async issue(context: SyncContext, syncedId: string): Promise<void> {
    const [synced] = await this.database.db.select().from(githubSyncedIssue).where(eq(githubSyncedIssue.id, syncedId));
    if (!synced) return;
    // Unlinked by a move (a trigger does it at once, so a move there and back counts): the badge still has to go.
    if (synced.unlinked) return synced.issueId ? this.unlink(synced, synced.issueId) : undefined;
    // Brought over once and purged here since: it is not made again.
    if (synced.issueId === null && (synced.localSnapshot !== null || synced.number === null)) {
      if (synced.number === null) return this.forget(synced);
      await this.note(synced.syncId, synced.number, null);
      return this.setIssue(synced.id, { unlinked: true, dirtyAt: null });
    }
    if (synced.issueId === null) return this.import(context, synced);
    if (synced.number === null) return this.publish(context, synced, synced.issueId);
    return this.merge(context, synced, synced.issueId, synced.number);
  }

  private token(context: SyncContext): Promise<string> {
    const { sync, key } = context;
    return this.github.installationToken(key, sync.installationId, sync.repositoryId);
  }

  private isOwn(context: SyncContext, item: ApiIssue | ApiComment): boolean {
    return (
      item.performed_via_github_app?.id === context.app.appId ||
      (item.user?.type === 'Bot' && item.user.login.toLowerCase() === `${context.app.slug}[bot]`.toLowerCase())
    );
  }

  /**
   * Whether the sync may send anything of this issue now. Asked after the text to send was read: a project made private
   * or an issue moved away meanwhile sends nothing of it (a move unlinks in its own transaction, by a trigger).
   */
  private async maySend(context: SyncContext, syncedId: string): Promise<boolean> {
    const [row] = await this.database.db
      .select({ sync: githubSync, projectAccess: project.access, teamAccess: team.access })
      .from(githubSync)
      .innerJoin(githubSyncedIssue, and(eq(githubSyncedIssue.id, syncedId), eq(githubSyncedIssue.unlinked, false)))
      .innerJoin(project, eq(project.id, githubSync.projectId))
      .innerJoin(team, eq(team.id, project.teamId))
      .where(eq(githubSync.id, context.sync.id));
    if (row?.sync.direction !== 'two_way' || row.sync.heldAt !== null) return false;
    return syncPause({ ...row.sync, projectAccess: row.projectAccess, teamAccess: row.teamAccess }) === null;
  }

  /** A GitHub issue made after the sync started, not here yet. */
  private async import(context: SyncContext, synced: SyncedIssueRow): Promise<void> {
    const { sync } = context;
    const number = synced.number as number;
    const token = await this.token(context);
    const found = await this.find(context, token, number);
    // The app's own issue is one it published: the row waiting for its number is the one that counts.
    if (!found || found.pull_request !== undefined || this.isOwn(context, found)) return this.forget(synced);
    const before = Math.floor(sync.createdAt.getTime() / 1000) * 1000;
    const stranger = !sync.repositoryPrivate && !TRUSTED.has(found.author_association ?? '');
    if (Date.parse(found.created_at) < before || stranger) {
      return this.setIssue(synced.id, { unlinked: true, dirtyAt: null });
    }
    await this.assertUnderLimit(sync.id);
    const snapshot = githubSnapshotOf(found);
    const issueId = await this.database.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(githubSyncedIssue)
        .where(eq(githubSyncedIssue.id, synced.id))
        .for('update');
      if (!current || current.issueId !== null) return null;
      const acting = await this.acting(tx, context, found.user);
      const labelIds = await this.labelIds(tx, sync.workspaceId, snapshot.labels);
      const assignee = await this.memberAmong(tx, context, snapshot.assignees);
      const id = await newId(tx);
      await issueCreate(
        {
          id,
          project_id: sync.projectId,
          title: snapshot.title,
          description: snapshot.body,
          label_ids: [...labelIds.values()],
          ...(assignee && { assignee_id: assignee }),
          ...(snapshot.state === 'closed' && { status: statusFromGithub(snapshot, 'todo') ?? 'done' }),
          // GitHub's text: a key in it names nothing of this workspace.
          references: false,
        },
        this.mutation(tx, acting),
      );
      await this.showLink(tx, context, id, found, found.user?.login ?? 'ghost');
      const local = await this.local(tx, id);
      if (!local) throw new Error('The imported issue was not written');
      await tx
        .update(githubSyncedIssue)
        .set({ issueId: id, githubSnapshot: snapshot, localSnapshot: local.snapshot })
        .where(eq(githubSyncedIssue.id, synced.id));
      return id;
    });
    if (issueId) await this.comments(context, synced.id, issueId, number);
  }

  /** A Thrustq issue made in a two-way sync's project, not on GitHub yet. */
  private async publish(context: SyncContext, synced: SyncedIssueRow, issueId: string): Promise<void> {
    const { sync } = context;
    const local = await this.local(this.database.db, issueId);
    if (!local || local.row.deletedAt !== null || local.row.projectId !== sync.projectId) return this.forget(synced);
    // An issue that was ever in another project holds what was written there, for that project's readers.
    const aliases = await this.database.db
      .select({ projectId: issueAlias.projectId })
      .from(issueAlias)
      .where(eq(issueAlias.issueId, issueId));
    if (aliases.length !== 1 || aliases[0]?.projectId !== sync.projectId) return this.forget(synced);
    if (!(await this.maySend(context, synced.id))) {
      const [now] = await this.database.db
        .select({ lostAccess: githubSync.lostAccess })
        .from(githubSync)
        .where(eq(githubSync.id, sync.id));
      // Access lost is no reason to never publish it: it waits.
      if (now?.lostAccess) throw new RepositoryUnavailable('The app has no access to the repository');
      return this.forget(synced);
    }

    const token = await this.token(context);
    const bot = encodeURIComponent(`${context.app.slug}[bot]`);
    // A run that died after GitHub made it left no number here.
    const own = await this.github.list(
      `/repos/${sync.repository}/issues?state=all&creator=${bot}&sort=created&direction=desc`,
      { schema: issueSchema.array(), token },
      1,
    );
    const labels = local.snapshot.labels.filter(fitsGithub);
    const login = await this.loginOf(sync.workspaceId, local.snapshot.assigneeId);
    const text = {
      title: local.snapshot.title.slice(0, GITHUB_TITLE_MAX),
      body: toGithubBody(local.snapshot.description, marker('issue', issueId)),
    };
    const status = githubStatusOf(local.snapshot.status);
    const found = own.find((i) => hasMarker(i.body, 'issue', issueId));
    let made =
      found ??
      (await this.github.request('POST', `/repos/${sync.repository}/issues`, {
        schema: issueSchema,
        token,
        body: { ...text, ...(labels.length > 0 && { labels }) },
      }));
    const path = `/repos/${sync.repository}/issues/${made.number}`;
    // One found may have been written before the latest edits here.
    if (found || (status.state === 'closed' && made.state !== 'closed')) {
      made = await this.github.request('PATCH', path, {
        schema: issueSchema,
        token,
        body: { ...(found && text), ...(status.state !== made.state && statusBody(status)) },
      });
    }
    const missing = found ? labels.filter((name) => !made.labels.some((l) => labelKey(l.name) === labelKey(name))) : [];
    if (missing.length > 0) {
      const all = await this.github.request('POST', `${path}/labels`, {
        schema: issueSchema.shape.labels,
        token,
        body: { labels: missing },
      });
      made = { ...made, labels: all };
    }
    // Asked apart: GitHub refuses a whole new issue over someone it will not assign, and only ignores them here.
    if (login) {
      made = await this.github.request('POST', `${path}/assignees`, {
        schema: issueSchema,
        token,
        body: { assignees: [login] },
      });
    }
    await this.database.transaction(async (tx) => {
      // The issue first, then its mapping: the order a move takes them in (the trigger).
      await lockIssue(tx, issueId);
      // Its `issues.opened` delivery may have come already, and noted it as an issue to bring over.
      await tx
        .delete(githubSyncedIssue)
        .where(
          and(
            eq(githubSyncedIssue.syncId, sync.id),
            eq(githubSyncedIssue.number, made.number),
            isNull(githubSyncedIssue.issueId),
          ),
        );
      const [row] = await tx
        .update(githubSyncedIssue)
        .set({ number: made.number, githubSnapshot: githubSnapshotOf(made), localSnapshot: local.snapshot })
        .where(and(eq(githubSyncedIssue.id, synced.id), isNotNull(githubSyncedIssue.issueId)))
        .returning({ id: githubSyncedIssue.id });
      if (row) await this.showLink(tx, context, issueId, made, null);
    });
    await this.comments(context, synced.id, issueId, made.number);
  }

  /** Both sides exist: each field is compared with what was last seen there. */
  private async merge(context: SyncContext, synced: SyncedIssueRow, issueId: string, number: number): Promise<void> {
    const { sync } = context;
    const local = await this.local(this.database.db, issueId);
    // In the trash: left as it is on GitHub, and picked up again if it is restored.
    if (local?.row.deletedAt) return;
    if (!local || local.row.projectId !== sync.projectId) return this.unlink(synced, issueId);
    const token = await this.token(context);
    const found = await this.find(context, token, number);
    // Deleted, or transferred: GitHub answers a transferred issue with the one in its new repository.
    const moved = found && !found.html_url.toLowerCase().includes(`/${sync.repository.toLowerCase()}/`);
    if (!found || moved) {
      await this.assertRepositoryStands(context);
      return this.unlink(synced, issueId);
    }

    const github = githubSnapshotOf(found);
    const seen = {
      github: synced.githubSnapshot ?? github,
      local: synced.localSnapshot ?? local.snapshot,
    };
    const push = await this.maySend(context, synced.id);
    const merge = mergeIssue(github, local.snapshot, seen, push);
    const onGithub = await this.push(context, token, number, issueId, local, github, merge.toGithub);
    const problems = await this.apply(context, synced.id, local, onGithub, merge, push);
    if (merge.toLocal.tooLong) {
      problems.push('Its description is longer than GitHub takes, so the edit made there was not brought back');
    }
    if (push && local.snapshot.labels.some((name) => !fitsGithub(name))) {
      problems.push('A label name is longer than GitHub takes, so it is not sent there');
    }
    await this.note(sync.id, number, problems[0] ?? null);
    await this.comments(context, synced.id, issueId, number);
  }

  /** Sends what changed here, and answers what GitHub then holds of it. */
  private async push(
    context: SyncContext,
    token: string,
    number: number,
    issueId: string,
    local: Local,
    github: GithubSnapshot,
    changesFor: Merge['toGithub'],
  ): Promise<GithubSnapshot> {
    const path = `/repos/${context.sync.repository}/issues/${number}`;
    let now = github;
    const { title, body, status, addLabels, removeLabels, assignee } = changesFor;
    if (title !== undefined || body !== undefined || status) {
      const answer = githubSnapshotOf(
        await this.github.request('PATCH', path, {
          schema: issueSchema,
          token,
          body: {
            ...(title !== undefined && { title }),
            ...(body !== undefined && { body: toGithubBody(local.snapshot.description, marker('issue', issueId)) }),
            ...(status && statusBody(status)),
          },
        }),
      );
      now = {
        ...now,
        ...(title !== undefined && { title: answer.title }),
        ...(body !== undefined && { body: answer.body }),
        ...(status && { state: answer.state, stateReason: answer.stateReason }),
      };
    }
    if (addLabels.length > 0) {
      await this.github.request('POST', `${path}/labels`, {
        schema: issueSchema.shape.labels,
        token,
        body: { labels: addLabels },
      });
      now = { ...now, labels: [...now.labels, ...addLabels] };
    }
    for (const name of removeLabels) {
      try {
        await this.github.request('DELETE', `${path}/labels/${encodeURIComponent(name)}`, {
          schema: issueSchema.shape.labels,
          token,
        });
      } catch (error) {
        if (!(error instanceof GithubError && error.gone)) throw error;
      }
      now = { ...now, labels: now.labels.filter((other) => labelKey(other) !== labelKey(name)) };
    }
    if (assignee) {
      // GitHub ignores someone who may not be assigned, so its answer says who is.
      const send = async (method: 'POST' | 'DELETE', userId: string | null) => {
        const login = await this.loginOf(context.sync.workspaceId, userId);
        if (!login) return;
        const answer = await this.github.request(method, `${path}/assignees`, {
          schema: issueSchema,
          token,
          body: { assignees: [login] },
        });
        now = { ...now, assignees: githubSnapshotOf(answer).assignees };
      };
      await send('DELETE', assignee.before);
      await send('POST', assignee.now);
    }
    return now;
  }

  /**
   * Writes what changed on GitHub, and keeps what both sides now hold. A field changed here while GitHub was being asked
   * is left alone: it still differs from what was seen, so the next run sends it.
   */
  private async apply(
    context: SyncContext,
    syncedId: string,
    before: Local,
    github: GithubSnapshot,
    { toLocal }: Merge,
    push: boolean,
  ): Promise<string[]> {
    const issueId = before.row.id;
    const problems: string[] = [];
    await this.database.transaction(async (tx) => {
      await lockIssue(tx, issueId);
      const [synced] = await tx
        .select()
        .from(githubSyncedIssue)
        .where(eq(githubSyncedIssue.id, syncedId))
        .for('update');
      if (!synced || synced.issueId !== issueId) return;
      const current = await this.local(tx, issueId);
      if (!current) return;
      const acting: Acting = {
        actor: { userId: context.app.createdBy, workspaceId: context.sync.workspaceId },
        // Nobody here did it: the owner is told of it too, and no one is named for it.
        external: { via: 'github', standIn: true },
      };
      const attempt = async (write: (mutation: MutationContext) => Promise<unknown>) => {
        try {
          await tx.transaction(async (savepoint) => void (await write(this.mutation(savepoint, acting))));
          return true;
        } catch (error) {
          const rejection = toRejection(error);
          if (!rejection) throw error;
          problems.push(rejection.message);
          return false;
        }
      };
      const was = before.snapshot;
      // Where nothing is sent, what was last seen here stays: a field changed here goes on counting as changed.
      const base = push ? was : (synced.localSnapshot ?? was);
      const seen = { ...base, labels: [...base.labels], kept: stillKept(synced.localSnapshot, was) };

      const { title, description, status, assignees } = toLocal;
      if (title !== undefined && current.snapshot.title === was.title && title !== was.title) {
        if (await attempt((m) => issueSetTitle({ issue_id: issueId, title }, m))) seen.title = title;
      }
      if (
        description !== undefined &&
        current.snapshot.description === was.description &&
        description !== was.description
      ) {
        const version = current.row.descriptionVersion;
        if (await attempt((m) => issueSetDescription({ issue_id: issueId, description, base_version: version }, m))) {
          seen.description = description;
        }
      }
      const target = status ? statusFromGithub(status, current.snapshot.status) : null;
      if (target && current.snapshot.status === was.status) {
        if (await attempt((m) => issueSetStatus({ issue_id: issueId, status: target }, m))) seen.status = target;
      }
      const wanted = await this.labelIds(tx, context.sync.workspaceId, [...toLocal.addLabels, ...toLocal.removeLabels]);
      for (const name of toLocal.addLabels) {
        const labelId = wanted.get(labelKey(name));
        // A label Thrustq does not have stays on GitHub only.
        if (!labelId) continue;
        if (await attempt((m) => issueAddLabel({ issue_id: issueId, label_id: labelId }, m))) seen.labels.push(name);
      }
      for (const name of toLocal.removeLabels) {
        const labelId = wanted.get(labelKey(name));
        if (!labelId) continue;
        if (await attempt((m) => issueRemoveLabel({ issue_id: issueId, label_id: labelId }, m))) {
          seen.labels = seen.labels.filter((other) => labelKey(other) !== labelKey(name));
        }
      }
      if (assignees && current.snapshot.assigneeId === was.assigneeId) {
        const next = await this.assigneeAfter(tx, context, current.snapshot.assigneeId, assignees);
        if (next !== undefined) {
          if (await attempt((m) => issueSetAssignee({ issue_id: issueId, assignee_id: next }, m))) {
            seen.assigneeId = next;
          }
        }
      }
      await tx
        .update(githubSyncedIssue)
        .set({ githubSnapshot: github, localSnapshot: seen })
        .where(eq(githubSyncedIssue.id, syncedId));
    });
    return problems;
  }

  /** Who is assigned here after the assignees changed on GitHub; `undefined` leaves it as it is. */
  private async assigneeAfter(
    tx: Transaction,
    context: SyncContext,
    current: string | null,
    { now, before }: NonNullable<Merge['toLocal']['assignees']>,
  ): Promise<string | null | undefined> {
    const theirs = current
      ? (
          await tx
            .select({ githubUserId: githubAccount.githubUserId })
            .from(githubAccount)
            .where(and(eq(githubAccount.workspaceId, context.sync.workspaceId), eq(githubAccount.userId, current)))
        )[0]?.githubUserId
      : undefined;
    if (theirs !== undefined && now.includes(theirs)) return undefined;
    const member = await this.memberAmong(tx, context, now);
    if (member) return member;
    // Someone who was never on the GitHub issue stays: GitHub said nothing about them.
    return theirs !== undefined && before.includes(theirs) ? null : undefined;
  }

  private async comments(context: SyncContext, syncedId: string, issueId: string, number: number): Promise<void> {
    const { sync } = context;
    const token = await this.token(context);
    const base = `/repos/${sync.repository}/issues`;
    const theirs = await this.github.list(
      `${base}/${number}/comments`,
      { schema: commentSchema.array(), token },
      COMMENT_PAGES,
    );
    // A list cut short can't tell that a comment was deleted.
    const complete = theirs.length < COMMENT_PAGES * 100;
    const byId = new Map(theirs.map((c) => [c.id, c]));
    const links = await this.database.db
      .select()
      .from(githubSyncedComment)
      .where(eq(githubSyncedComment.syncedIssueId, syncedId));
    const ours = await this.database.db
      .select()
      .from(comment)
      .where(eq(comment.issueId, issueId))
      .orderBy(asc(comment.createdAt), asc(comment.id));
    const local = new Map(ours.map((c) => [c.id, c]));
    const send = await this.maySend(context, syncedId);

    for (const link of links) {
      if (link.dropped) continue;
      const mine = link.commentId ? local.get(link.commentId) : undefined;
      if (link.origin === 'github') {
        await this.followGithub(context, link, byId.get(link.githubCommentId ?? 0), mine, complete);
      } else if (send) {
        await this.followThrustq(context, token, base, number, link, byId, mine, theirs, complete);
      }
    }

    const linked = new Set(links.map((l) => l.githubCommentId));
    const since = Math.floor(sync.createdAt.getTime() / 1000) * 1000;
    for (const theirComment of theirs) {
      if (linked.has(theirComment.id) || this.isOwn(context, theirComment)) continue;
      if (Date.parse(theirComment.created_at) < since) continue;
      await this.takeComment(context, syncedId, issueId, theirComment);
    }

    if (!send) return;
    const known = new Set(links.map((l) => l.commentId));
    // What an import brought from another system was written there, however late.
    const imported = await this.database.db
      .select({ commentId: issueImportLink.commentId })
      .from(issueImportLink)
      .where(and(eq(issueImportLink.issueId, issueId), eq(issueImportLink.kind, 'comment')));
    for (const { commentId } of imported) known.add(commentId);
    for (const mine of ours) {
      if (known.has(mine.id) || mine.externalAuthor !== null || mine.createdAt < sync.localSince) continue;
      // Noted before it is sent, so a run that dies finds it again by its marker rather than posting it twice.
      const [link] = await this.database.db
        .insert(githubSyncedComment)
        .values({ syncedIssueId: syncedId, commentId: mine.id, origin: 'thrustq' })
        .onConflictDoNothing()
        .returning();
      if (link) await this.postComment(context, token, base, number, link, mine);
    }
  }

  /** A comment written on GitHub: its copy here follows it. */
  private async followGithub(
    context: SyncContext,
    link: CommentLink,
    theirs: ApiComment | undefined,
    mine: typeof comment.$inferSelect | undefined,
    complete: boolean,
  ): Promise<void> {
    if (!theirs && !complete) return;
    if (!mine) return this.setComment(link.id, { dropped: true });
    // As an owner, on the integration's own authority: whoever the copy is recorded under may be gone.
    const acting: Acting = {
      actor: { userId: context.app.createdBy, workspaceId: context.sync.workspaceId },
      external: { via: 'github', standIn: true, copy: true },
    };
    const body = theirs ? fromGithubText(theirs.body) : null;
    if (body !== null && (body === link.githubBody || body === '')) return;
    try {
      await this.database.transaction(async (tx) => {
        if (body === null) await commentDelete({ comment_id: mine.id }, this.mutation(tx, acting));
        else await commentEdit({ comment_id: mine.id, body }, this.mutation(tx, acting));
      });
    } catch (error) {
      // Refused (an archived project): tried again the next time the issue is looked at.
      if (!toRejection(error)) throw error;
      return;
    }
    await this.setComment(link.id, body === null ? { dropped: true } : { githubBody: body, localBody: body });
  }

  /** A comment written here: its copy on GitHub follows it. */
  private async followThrustq(
    context: SyncContext,
    token: string,
    base: string,
    number: number,
    link: CommentLink,
    byId: ReadonlyMap<number, ApiComment>,
    mine: typeof comment.$inferSelect | undefined,
    theirs: readonly ApiComment[],
    complete: boolean,
  ): Promise<void> {
    const commentId = link.commentId as string;
    let githubCommentId = link.githubCommentId;
    let sent = link.localBody;
    if (githubCommentId === null) {
      const posted = theirs.find((c) => hasMarker(c.body, 'comment', commentId));
      if (!posted) {
        if (!mine) return this.setComment(link.id, { dropped: true });
        return this.postComment(context, token, base, number, link, mine);
      }
      // What it says may be older than the text here: it is brought up to date below.
      githubCommentId = posted.id;
      sent = null;
      await this.setComment(link.id, { githubCommentId, githubBody: fromGithubText(posted.body) });
    }
    const copy = byId.get(githubCommentId);
    if (!mine) {
      if (copy || !complete) {
        try {
          await this.github.request('DELETE', `${base}/comments/${githubCommentId}`, {
            schema: createdCommentSchema.nullable(),
            token,
          });
        } catch (error) {
          if (!(error instanceof GithubError && error.gone)) throw error;
        }
      }
      return this.setComment(link.id, { dropped: true });
    }
    if (!copy && complete) return this.setComment(link.id, { dropped: true });
    if (mine.body === sent) return;
    const answer = await this.github.request('PATCH', `${base}/comments/${githubCommentId}`, {
      schema: createdCommentSchema,
      token,
      body: { body: await this.commentBody(mine) },
    });
    await this.setComment(link.id, { localBody: mine.body, githubBody: fromGithubText(answer.body) });
  }

  private async postComment(
    context: SyncContext,
    token: string,
    base: string,
    number: number,
    link: CommentLink,
    mine: typeof comment.$inferSelect,
  ): Promise<void> {
    if (!(await this.maySend(context, link.syncedIssueId))) return;
    const answer = await this.github.request('POST', `${base}/${number}/comments`, {
      schema: createdCommentSchema,
      token,
      body: { body: await this.commentBody(mine) },
    });
    await this.setComment(link.id, {
      githubCommentId: answer.id,
      localBody: mine.body,
      githubBody: fromGithubText(answer.body),
    });
  }

  private async commentBody(mine: typeof comment.$inferSelect): Promise<string> {
    const [author] = await this.database.db.select({ name: user.name }).from(user).where(eq(user.id, mine.authorId));
    const head = `**${shownName(author?.name)}** commented:\n\n`;
    return `${head}${toGithubBody(mine.body, marker('comment', mine.id)).slice(-(65_536 - head.length))}`;
  }

  private async takeComment(
    context: SyncContext,
    syncedId: string,
    issueId: string,
    theirs: ApiComment,
  ): Promise<void> {
    const body = fromGithubText(theirs.body);
    if (body === '') return;
    const [recent] = await this.database.db
      .select({ count: sql<number>`count(*)::int` })
      .from(githubSyncedComment)
      .innerJoin(githubSyncedIssue, eq(githubSyncedIssue.id, githubSyncedComment.syncedIssueId))
      .where(
        and(
          eq(githubSyncedIssue.syncId, context.sync.id),
          eq(githubSyncedComment.origin, 'github'),
          sql`${githubSyncedComment.createdAt} > now() - interval '1 hour'`,
        ),
      );
    if ((recent?.count ?? 0) >= IMPORTED_COMMENTS_PER_HOUR) throw new ImportLimitReached('comments');
    try {
      await this.database.transaction(async (tx) => {
        const id = await newId(tx);
        // The row first: a second run waits here and then finds the comment taken.
        const [link] = await tx
          .insert(githubSyncedComment)
          .values({
            syncedIssueId: syncedId,
            commentId: id,
            githubCommentId: theirs.id,
            origin: 'github',
            githubBody: body,
            localBody: body,
          })
          .onConflictDoNothing()
          .returning({ id: githubSyncedComment.id });
        if (!link) return;
        const acting = await this.acting(tx, context, theirs.user);
        await commentCreate({ id, issue_id: issueId, body, references: false }, this.mutation(tx, acting));
      });
    } catch (error) {
      // An archived project takes no comment. It is not noted, so it comes over if the project is restored.
      if (!toRejection(error)) throw error;
    }
  }

  private async setComment(linkId: string, values: Partial<CommentLink>): Promise<void> {
    await this.database.db.update(githubSyncedComment).set(values).where(eq(githubSyncedComment.id, linkId));
  }

  private mutation(tx: Transaction, acting: Acting): MutationContext {
    return {
      tx,
      actor: acting.actor,
      permissions: this.permissions,
      now: this.clock.now(),
      origin: 'integration',
      external: acting.external,
    };
  }

  /** The connected member a GitHub user is, if they see the project; else the owner stands in for them. */
  private async acting(
    tx: Transaction,
    context: SyncContext,
    githubUser: { id: number; login: string } | null,
  ): Promise<Acting> {
    const { workspaceId } = context.sync;
    const userId = githubUser ? await this.memberAmong(tx, context, [githubUser.id]) : null;
    if (userId) return { actor: { userId, workspaceId }, external: { via: 'github', standIn: false } };
    return {
      actor: { userId: context.app.createdBy, workspaceId },
      external: { via: 'github', standIn: true, author: githubUser?.login ?? 'ghost' },
    };
  }

  /** The first of these GitHub users who is a connected member and sees the sync's project. */
  private async memberAmong(
    tx: Transaction,
    context: SyncContext,
    githubUserIds: readonly number[],
  ): Promise<string | null> {
    const { workspaceId, projectId } = context.sync;
    for (const githubUserId of githubUserIds) {
      const [account] = await tx
        .select({ userId: githubAccount.userId })
        .from(githubAccount)
        .where(and(eq(githubAccount.workspaceId, workspaceId), eq(githubAccount.githubUserId, githubUserId)));
      if (account && (await this.permissions.canSeeProject(tx, { userId: account.userId, workspaceId }, projectId))) {
        return account.userId;
      }
    }
    return null;
  }

  private async loginOf(workspaceId: string, userId: string | null): Promise<string | null> {
    if (!userId) return null;
    const [account] = await this.database.db
      .select({ login: githubAccount.login })
      .from(githubAccount)
      .where(and(eq(githubAccount.workspaceId, workspaceId), eq(githubAccount.userId, userId)));
    return account?.login ?? null;
  }

  /** The workspace's labels of these names, by `labelKey`. Groups are never on an issue. */
  private async labelIds(tx: Transaction, workspaceId: string, names: readonly string[]): Promise<Map<string, string>> {
    if (names.length === 0) return new Map();
    const wanted = new Set(names.map(labelKey));
    const rows = await tx
      .select({ id: label.id, name: label.name })
      .from(label)
      .where(and(eq(label.workspaceId, workspaceId), ne(label.isGroup, true)));
    return new Map(rows.filter((l) => wanted.has(labelKey(l.name))).map((l) => [labelKey(l.name), l.id]));
  }

  async local(client: Transaction | Database['db'], issueId: string): Promise<Local | null> {
    const [row] = await client.select().from(issue).where(eq(issue.id, issueId));
    if (!row) return null;
    const labels = await client
      .select({ name: label.name })
      .from(issueLabel)
      .innerJoin(label, eq(label.id, issueLabel.labelId))
      .where(eq(issueLabel.issueId, issueId))
      .orderBy(asc(label.name));
    return {
      row,
      snapshot: {
        title: row.title,
        description: row.description,
        status: row.status,
        labels: labels.map((l) => l.name),
        assigneeId: row.assigneeId,
      },
    };
  }

  /**
   * Passes only when an issue GitHub no longer shows really left: the installation still has the repository, under this
   * name, with issues on. A repository renamed, taken away or with issues off answers for every issue the same way.
   */
  private async assertRepositoryStands(context: SyncContext): Promise<void> {
    const { sync, key } = context;
    this.github.forget(key.appId);
    const lost = async () => {
      await this.database.db.update(githubSync).set({ lostAccess: true }).where(eq(githubSync.id, sync.id));
      return new RepositoryUnavailable('The app has no access to the repository');
    };
    let repository: { id: number; full_name: string; private: boolean; has_issues?: boolean } | undefined;
    try {
      const all = await this.github.list(
        '/installation/repositories',
        { schema: installationRepositoriesSchema, token: await this.token(context) },
        1,
        (answer) => answer.repositories,
      );
      repository = all.find((r) => r.id === sync.repositoryId);
    } catch (error) {
      if (error instanceof GithubError && (error.gone || error.status === 422)) throw await lost();
      throw error;
    }
    if (!repository) throw await lost();
    if (repository.full_name !== sync.repository) {
      await this.database.db
        .update(githubSync)
        .set({ repository: repository.full_name, repositoryPrivate: repository.private })
        .where(eq(githubSync.id, sync.id));
      throw new RepositoryRenamed();
    }
    if (repository.has_issues === false) throw new RepositoryUnavailable('Issues are turned off in the repository');
  }

  private async setIssue(id: string, values: { unlinked?: boolean; dirtyAt?: SQL | null }): Promise<void> {
    await this.database.db.update(githubSyncedIssue).set(values).where(eq(githubSyncedIssue.id, id));
  }

  private async find(context: SyncContext, token: string, number: number): Promise<ApiIssue | null> {
    try {
      return await this.github.request('GET', `/repos/${context.sync.repository}/issues/${number}`, {
        schema: issueSchema,
        token,
      });
    } catch (error) {
      if (error instanceof GithubError && error.gone) return null;
      throw error;
    }
  }

  private async assertUnderLimit(syncId: string): Promise<void> {
    const [recent] = await this.database.db
      .select({ count: sql<number>`count(*)::int` })
      .from(githubSyncedIssue)
      .innerJoin(issueGithub, eq(issueGithub.issueId, githubSyncedIssue.issueId))
      .where(
        and(
          eq(githubSyncedIssue.syncId, syncId),
          isNotNull(issueGithub.author),
          sql`${issueGithub.createdAt} > now() - interval '1 hour'`,
        ),
      );
    if ((recent?.count ?? 0) >= IMPORTED_ISSUES_PER_HOUR) throw new ImportLimitReached('issues');
  }

  /** What the issue shows of its GitHub issue. `author` is set for one that came from GitHub. */
  private async showLink(
    tx: Transaction,
    context: SyncContext,
    issueId: string,
    found: ApiIssue,
    author: string | null,
  ): Promise<void> {
    const [row] = await tx
      .insert(issueGithub)
      .values({
        workspaceId: context.sync.workspaceId,
        issueId,
        repository: context.sync.repository,
        number: found.number,
        url: found.html_url,
        author,
        twoWay: context.sync.direction === 'two_way',
      })
      .onConflictDoNothing()
      .returning({ id: issueGithub.id });
    if (row) await changes.upsert(tx, 'issue_github', row.id);
  }

  private async note(syncId: string, number: number, problem: string | null): Promise<void> {
    const mine = `#${number}: `;
    await this.database.db
      .update(githubSync)
      .set({ problem: problem ? `${mine}${problem}` : null })
      .where(and(eq(githubSync.id, syncId), problem ? undefined : sql`starts_with(${githubSync.problem}, ${mine})`));
  }

  private async forget(synced: SyncedIssueRow): Promise<void> {
    await this.database.db.delete(githubSyncedIssue).where(eq(githubSyncedIssue.id, synced.id));
  }

  /** Stops keeping the two together. The row stays, so the GitHub issue is not brought over again. */
  private async unlink(synced: SyncedIssueRow, issueId: string): Promise<void> {
    if (synced.number !== null) await this.note(synced.syncId, synced.number, null);
    await this.database.transaction(async (tx) => {
      await tx
        .update(githubSyncedIssue)
        .set({ unlinked: true, dirtyAt: null })
        .where(eq(githubSyncedIssue.id, synced.id));
      const unlinked = await tx.delete(issueGithub).where(eq(issueGithub.issueId, issueId)).returning();
      if (unlinked.length > 0) await changes.delete(tx, 'issue_github', unlinked);
    });
  }
}
