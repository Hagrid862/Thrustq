import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  type ActivityEntry,
  type ActivityPage,
  type Comment,
  type CommentPage,
  cycleLabel,
  cycleRolloverText,
  fold,
  ISSUE_API_PAGE_DEFAULT,
  ISSUE_API_RELATIONS_MAX,
  ISSUE_API_SUB_ISSUES_MAX,
  ISSUE_TRASH_DAYS,
  type Issue,
  type IssueDetail,
  type IssueFilter,
  type IssueListQuery,
  type IssuePage,
  type IssueRelationEntry,
  type IssueRelationKey,
  issueFilterClock,
  issueFilterConditions,
  issueRelationSide,
  issueSortSchema,
  parseIssueFilterParam,
  type ReactionSummary,
  type SavedViewScope,
  storedFiltersToIssueFilter,
  type TrashPage,
  type TrashQuery,
  utcDate,
} from '@thrustq/shared';
import { and, desc, eq, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { Database, isAnyUuid, type Transaction } from '../database/database.js';
import {
  activityEvent,
  activityEventRef,
  comment,
  cycle,
  dueDateKey,
  issue,
  issueAlias,
  issueLabel,
  issueRelation,
  priorityRank,
  project,
  reaction,
  savedView,
} from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { projectVisibleTo, teamVisibleTo } from '../permission/visibility.js';
import { visibleRows } from '../resource-api/resource-rows.service.js';
import { isDateKey, isTimestampKey } from './cursor-keys.js';
import { issueFilterWhere } from './filter-sql.js';
import {
  beginTextRead,
  issuesAmong,
  issuesOf,
  issuesWithRareWord,
  textHasEvery,
  titlesAndDescriptionsWith,
} from './fold-sql.js';
import { keyOf, personRefs, reactionSummaries, summaries } from './issue-views.js';
import { expensiveReads } from './read-gate.js';
import { firstRows } from './stretches.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `WEB-42`: the project's prefix and a number that fits the column. */
const KEY = /^([A-Za-z]{2,5})-([0-9]{1,9})$/;

const commentColumns = {
  id: comment.id,
  issueId: comment.issueId,
  authorId: comment.authorId,
  externalAuthor: comment.externalAuthor,
  body: comment.body,
  editedAt: comment.editedAt,
  createdAt: comment.createdAt,
  parentId: comment.parentId,
  resolvedAt: comment.resolvedAt,
  resolvedBy: comment.resolvedBy,
};

/** The reactions on one comment, or with `null` the ones on the description. */
const onTarget = (commentId: string | null): SQL =>
  commentId === null ? isNull(reaction.commentId) : eq(reaction.commentId, commentId);

type CommentRecord = Pick<typeof comment.$inferSelect, keyof typeof commentColumns>;

/** Comment rows of one issue the caller can see, as the API answers with them. */
async function commentViews(tx: Transaction, workspaceId: string, rows: readonly CommentRecord[]): Promise<Comment[]> {
  if (rows.length === 0) return [];
  const reactions = await reactionSummaries(
    tx,
    workspaceId,
    isAnyUuid(
      reaction.commentId,
      rows.map((row) => row.id),
    ),
  );
  const people = await personRefs(
    tx,
    workspaceId,
    rows.flatMap((row) => (row.resolvedBy ? [row.authorId, row.resolvedBy] : [row.authorId])),
  );
  const person = (id: string) => people.get(id) ?? { id, name: null };
  return rows.map((row) => ({
    id: row.id,
    issue_id: row.issueId,
    author: person(row.authorId),
    external_author: row.externalAuthor,
    body: row.body,
    created_at: row.createdAt.toISOString(),
    edited_at: row.editedAt?.toISOString() ?? null,
    parent_id: row.parentId,
    resolved_at: row.resolvedAt?.toISOString() ?? null,
    resolved_by: row.resolvedBy ? person(row.resolvedBy) : null,
    reactions: reactions.get(row.id) ?? [],
  }));
}

/** The issue a request named, found among what the caller can see. */
export interface ResolvedIssue {
  readonly id: string;
  readonly workspaceId: string;
  /** Set when the text was an old key of the issue (it moved): that key. */
  readonly movedFrom: string | null;
}

const currentProject = alias(project, 'current_project');

const pageSize = (limit: string | undefined) => (limit === undefined ? ISSUE_API_PAGE_DEFAULT : Number(limit));

/** What an opaque cursor holds: the last row's sort key as the database wrote it, and its id. */
interface Cursor {
  readonly sort: string;
  readonly order: string;
  readonly key: string;
  readonly id: string;
}

const encodeCursor = (cursor: Cursor): string => Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');

/** Whether a cursor's sort key is one the database can cast back to the type of its sort. */
const KEY_CHECKS = {
  timestamptz: isTimestampKey,
  integer: (text: string) => /^[0-9]{1,9}$/.test(text),
  // The word for "no date" is the one of the order: it sorts last either way.
  date: (text: string, order: 'asc' | 'desc') =>
    text === (order === 'asc' ? 'infinity' : '-infinity') || isDateKey(text),
  // A timestamp with the same word for "none": the SLA deadline.
  deadline: (text: string, order: 'asc' | 'desc') =>
    text === (order === 'asc' ? 'infinity' : '-infinity') || isTimestampKey(text),
} as const;

/**
 * The cursor `text` stands for, or a 400. A cursor is opaque to the client but not trusted: it must name a sort this
 * route has and carry a key of that sort's type, so a cursor from another route (or made up) is refused here and
 * never reaches the cast in SQL, where it would be a 500.
 */
function decodeCursor(text: string, sorts: readonly (keyof typeof SORTS)[]): Cursor {
  try {
    const value = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as Partial<Cursor>;
    const sort = sorts.find((name) => name === value.sort);
    const found = sort === undefined ? undefined : SORTS[sort];
    if (
      found !== undefined &&
      (value.order === 'asc' || value.order === 'desc') &&
      typeof value.key === 'string' &&
      KEY_CHECKS['check' in found ? found.check : found.type](value.key, value.order) &&
      typeof value.id === 'string' &&
      UUID.test(value.id)
    ) {
      return value as Cursor;
    }
  } catch {
    // Falls through: not one of ours.
  }
  throw new BadRequestException('The cursor is not valid');
}

/** The position in the trash: the deletion time as the database wrote it, and the id. */
function decodeTrashCursor(text: string): { t: string; id: string } {
  try {
    const value = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as Partial<{ t: string; id: string }>;
    if (typeof value.t === 'string' && isTimestampKey(value.t) && typeof value.id === 'string' && UUID.test(value.id)) {
      return { t: value.t, id: value.id };
    }
  } catch {
    // Falls through: not one of ours.
  }
  throw new BadRequestException('The cursor is not valid');
}

/** The deadline of a running SLA, else `none`. */
function slaKey(none: 'infinity' | '-infinity'): SQL {
  const running = sql`case when ${issue.slaCompletedAt} is null then ${issue.slaBreachesAt} end`;
  return sql`coalesce(${running}, ${sql.raw(`'${none}'`)}::timestamptz)`;
}

/** What an issue is sorted by: the SQL of the key, the type its text form is cast back to, and the default order. */
const SORTS = {
  updated_at: { key: sql`${issue.updatedAt}`, type: 'timestamptz', defaultOrder: 'desc' },
  created_at: { key: sql`${issue.createdAt}`, type: 'timestamptz', defaultOrder: 'desc' },
  priority: { key: priorityRank(issue.priority), type: 'integer', defaultOrder: 'asc' },
  // An issue without a due date comes last in either direction: `infinity` is after every date, `-infinity` before.
  due_date: {
    key: dueDateKey(issue.dueDate, 'infinity'),
    descKey: dueDateKey(issue.dueDate, '-infinity'),
    type: 'date',
    defaultOrder: 'asc',
  },
  // The nearest running deadline first, as the lists order by SLA (#708): a finished one and none come last either way.
  sla: {
    key: slaKey('infinity'),
    descKey: slaKey('-infinity'),
    type: 'timestamptz',
    check: 'deadline',
    defaultOrder: 'asc',
  },
} as const;

/**
 * Reads issues for the HTTP endpoints (#405). Everything is read in one snapshot, and every issue is reached through
 * the sync pull's own filter, `projectVisibleTo` (`permission/visibility.ts`): a project the caller can't see has no
 * issue here, whether it is named, filtered by or looked up by key. A hidden id and a missing one answer the same.
 */
@Injectable()
export class IssueReader {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
  ) {}

  /**
   * `GET /api/workspaces/{workspaceId}/trash`: the deleted issues of the projects the caller can see, the last deleted
   * first. 404 when the caller is not a current member of the workspace.
   */
  trash(userId: string, workspaceId: string, query: TrashQuery): Promise<TrashPage> {
    return this.database.snapshot(async (tx) => {
      await this.permissions.assertMember(tx, { userId, workspaceId });
      const limit = pageSize(query.limit);
      const where = [
        eq(project.workspaceId, workspaceId),
        projectVisibleTo(userId, project.id),
        isNotNull(issue.deletedAt),
        ...(query.project_id ? [eq(project.id, query.project_id)] : []),
      ];
      if (query.cursor !== undefined) {
        const cursor = decodeTrashCursor(query.cursor);
        where.push(sql`(${issue.deletedAt}, ${issue.id}) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)`);
      }
      const rows = await tx
        .select({
          id: issue.id,
          deletedAt: issue.deletedAt,
          deletedBy: issue.deletedBy,
          deletedText: sql<string>`${issue.deletedAt}::text`,
        })
        .from(issue)
        .innerJoin(project, eq(project.id, issue.projectId))
        .where(and(...where))
        .orderBy(desc(issue.deletedAt), desc(issue.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const found = new Map(
        (
          await summaries(
            tx,
            workspaceId,
            page.map((row) => row.id),
            { deleted: true },
          )
        ).map((summary) => [summary.id, summary]),
      );
      const people = await personRefs(
        tx,
        workspaceId,
        page.flatMap((row) => (row.deletedBy ? [row.deletedBy] : [])),
      );
      return {
        items: page.flatMap((row) => {
          const summary = found.get(row.id);
          if (!summary || !row.deletedAt) return [];
          return [
            {
              ...summary,
              deleted_at: row.deletedAt.toISOString(),
              deleted_by: row.deletedBy ? (people.get(row.deletedBy) ?? null) : null,
              purge_at: new Date(row.deletedAt.getTime() + ISSUE_TRASH_DAYS * 86_400_000).toISOString(),
            },
          ];
        }),
        next_cursor:
          rows.length > limit && last
            ? Buffer.from(JSON.stringify({ t: last.deletedText, id: last.id })).toString('base64url')
            : null,
      };
    });
  }

  /** `GET /api/workspaces/{workspaceId}/issues`. 404 when the caller is not a current member of the workspace. */
  async list(userId: string, workspaceId: string, query: IssueListQuery): Promise<IssuePage> {
    const view = query.view_id === undefined ? undefined : await this.savedView(userId, workspaceId, query.view_id);
    // A text query may scan every visible text: it takes a turn at the gate, the other lists don't.
    const reads = looksForText(query) || (view !== undefined && readsContent(view.filter));
    return reads
      ? expensiveReads.run(userId, () => this.listNow(userId, workspaceId, query, view, true))
      : this.listNow(userId, workspaceId, query, view, false);
  }

  /** A saved view the person sees (#713), with its filter in the current shape. 404 for any other. */
  private savedView(userId: string, workspaceId: string, viewId: string): Promise<View> {
    return this.database.snapshot(async (tx) => {
      const visible = await visibleRows(tx, this.permissions, { userId, workspaceId }, 'saved_view');
      const [found] = await tx
        .select({
          scope: savedView.scope,
          projectId: savedView.projectId,
          teamId: savedView.teamId,
          filters: savedView.filters,
        })
        .from(savedView)
        .where(and(visible, eq(savedView.id, viewId.toLowerCase())));
      if (!found) throw new NotFoundException();
      return { ...found, filter: storedFiltersToIssueFilter(found.filters) };
    });
  }

  private listNow(
    userId: string,
    workspaceId: string,
    query: IssueListQuery,
    view: View | undefined,
    reads: boolean,
  ): Promise<IssuePage> {
    const actor: Actor = { userId, workspaceId };
    return this.database.snapshot(async (tx) => {
      if (reads) await beginTextRead(tx);
      await this.permissions.assertMember(tx, actor);
      const sort = SORTS[query.sort ?? 'updated_at'];
      const order = query.order ?? sort.defaultOrder;
      const limit = pageSize(query.limit);
      const sortKey = order === 'desc' && 'descKey' in sort ? sort.descKey : sort.key;
      const inProjects = [
        eq(project.workspaceId, workspaceId),
        projectVisibleTo(userId, project.id),
        ...projectFilters(query),
        ...(view?.scope === 'project' && view.projectId ? [eq(project.id, view.projectId)] : []),
        ...(view?.scope === 'team' && view.teamId ? [eq(project.teamId, view.teamId)] : []),
      ];
      // The same projects again, as ids the planner has statistics for. Without them it can't tell a person or a
      // filter that reaches a few issues from one that reaches them all, and walks a whole page-order index to find
      // the few (#608).
      const projects = await tx
        .select({ id: project.id })
        .from(project)
        .where(and(...inProjects));
      const projectIds = projects.map((row) => row.id);
      const where = [
        ...inProjects,
        isAnyUuid(issue.projectId, projectIds),
        isNull(issue.deletedAt),
        ...(query.include_archived === 'true' ? [] : [isNull(issue.archivedAt)]),
        ...filters(userId, query),
        ...(view ? viewFilters(userId, view, query.time_zone) : []),
      ];
      // What follows a cursor: the rest of the issues with its key, then the later keys.
      let stretches: SQL[][] = [[]];
      if (query.cursor !== undefined) {
        const cursor = decodeCursor(query.cursor, issueSortSchema.options);
        if (cursor.sort !== (query.sort ?? 'updated_at') || cursor.order !== order) {
          throw new BadRequestException('The cursor is for another sort or order');
        }
        const compare = order === 'desc' ? sql`<` : sql`>`;
        const key = sql`${cursor.key}::${sql.raw(sort.type)}`;
        stretches = [
          [sql`${sortKey} = ${key}`, sql`${issue.id} ${compare} ${cursor.id}::uuid`],
          [sql`${sortKey} ${compare} ${key}`],
        ];
      }
      const direction = sql.raw(order);
      // Every word is in the title or the description, folded as the search folds (accents and case don't count).
      const words = query.q ? [...new Set(fold(query.q).trim().split(/\s+/))] : null;
      const rows = words
        ? await textPage(tx, {
            projectIds,
            among: await issuesWithRareWord(tx, workspaceId, words, (word) =>
              titlesAndDescriptionsWith(workspaceId, word),
            ),
            where: and(...where, or(...stretches.map((stretch) => and(...stretch)))),
            sortKey,
            direction,
            words,
            take: limit + 1,
          })
        : await firstRows(stretches, limit + 1, (stretch, take) =>
            tx
              .select({ id: issue.id, sortKey: sql<string>`(${sortKey})::text` })
              .from(issue)
              .innerJoin(project, eq(project.id, issue.projectId))
              .where(and(...where, ...stretch))
              .orderBy(sql`${sortKey} ${direction}`, sql`${issue.id} ${direction}`)
              .limit(take),
          );
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: await summaries(
          tx,
          workspaceId,
          page.map((row) => row.id),
        ),
        next_cursor:
          rows.length > limit && last
            ? encodeCursor({ sort: query.sort ?? 'updated_at', order, key: last.sortKey, id: last.id })
            : null,
      };
    });
  }

  /**
   * The issue a request names: its id, or its key (`WEB-42`, an old key of an issue that moved too). 404 for anything
   * the caller can't see, however it is named. A key is looked up through `issue_alias` like the web app's, and the
   * caller must see **both** the project of the alias and the issue's project now, as the sync pull requires (a person
   * who sees `OPEN` but not `SECR` gets no issue from `SECR-3` after it moved out of `SECR`). When several of the
   * caller's workspaces have the key it is a 400, and `workspace_id` says which.
   */
  async resolve(
    tx: Transaction,
    userId: string,
    reference: string,
    workspaceId?: string,
    // Only what deals with the trash looks an issue up in it.
    { includeDeleted = false }: { includeDeleted?: boolean } = {},
  ): Promise<ResolvedIssue> {
    const alive = includeDeleted ? undefined : isNull(issue.deletedAt);
    const inWorkspace = (column: SQL) => (workspaceId === undefined ? sql`true` : sql`${column} = ${workspaceId}`);
    if (UUID.test(reference)) {
      const [row] = await tx
        .select({ id: issue.id, workspaceId: project.workspaceId })
        .from(issue)
        .innerJoin(project, eq(project.id, issue.projectId))
        .where(
          and(
            eq(issue.id, reference.toLowerCase()),
            projectVisibleTo(userId, project.id),
            alive,
            inWorkspace(sql`${project.workspaceId}`),
          ),
        );
      if (!row) throw new NotFoundException();
      return { id: row.id, workspaceId: row.workspaceId, movedFrom: null };
    }
    const match = KEY.exec(reference);
    const number = match ? Number(match[2]) : Number.NaN;
    if (!match || !Number.isSafeInteger(number) || number < 1 || number > 2_147_483_647) throw new NotFoundException();
    const prefix = (match[1] as string).toUpperCase();
    const aliasProject = alias(project, 'alias_project');
    const rows = await tx
      .select({
        id: issue.id,
        workspaceId: currentProject.workspaceId,
        current: issue.projectId,
        aliasProjectId: issueAlias.projectId,
      })
      .from(issueAlias)
      .innerJoin(aliasProject, eq(aliasProject.id, issueAlias.projectId))
      .innerJoin(issue, eq(issue.id, issueAlias.issueId))
      .innerJoin(currentProject, eq(currentProject.id, issue.projectId))
      .where(
        and(
          eq(aliasProject.prefix, prefix),
          eq(issueAlias.number, number),
          projectVisibleTo(userId, aliasProject.id),
          projectVisibleTo(userId, currentProject.id),
          inWorkspace(sql`${aliasProject.workspaceId}`),
          alive,
        ),
      );
    const [first] = rows;
    if (!first) throw new NotFoundException();
    if (new Set(rows.map((row) => row.workspaceId)).size > 1) {
      throw new BadRequestException('Several of your workspaces have this key: pass workspace_id');
    }
    return {
      id: first.id,
      workspaceId: first.workspaceId,
      movedFrom: first.aliasProjectId === first.current ? null : keyOf(prefix, number),
    };
  }

  /** The issue a write names, looked up like a read: 404 for anything the caller can't see. */
  locate(
    userId: string,
    reference: string,
    workspaceId?: string,
    options?: { includeDeleted?: boolean },
  ): Promise<ResolvedIssue> {
    return this.database.snapshot((tx) => this.resolve(tx, userId, reference, workspaceId, options));
  }

  /** The comment a write made, as the caller reads it now. 404 when its issue is not one they can see. */
  commentNow(userId: string, workspaceId: string, commentId: string): Promise<Comment> {
    return this.database.snapshot(async (tx) => {
      const [row] = await tx
        .select(commentColumns)
        .from(comment)
        .innerJoin(issue, eq(issue.id, comment.issueId))
        .innerJoin(project, eq(project.id, issue.projectId))
        .where(
          and(
            eq(comment.id, commentId),
            eq(project.workspaceId, workspaceId),
            projectVisibleTo(userId, project.id),
            isNull(issue.deletedAt),
          ),
        );
      if (!row) throw new NotFoundException();
      const [made] = await commentViews(tx, workspaceId, [row]);
      if (!made) throw new NotFoundException();
      return made;
    });
  }

  /** The reactions of one target (`null`: the description) of an issue the caller was already found to see. */
  reactionsNow(found: ResolvedIssue, commentId: string | null): Promise<ReactionSummary[]> {
    return this.database.snapshot(async (tx) => {
      const of = await reactionSummaries(
        tx,
        found.workspaceId,
        and(eq(reaction.issueId, found.id), onTarget(commentId)),
      );
      return of.get(commentId) ?? [];
    });
  }

  /** Whether the issue has, or had, a comment with this id: what the routes under `comments/{commentId}` need. */
  async isCommentOf(issueId: string, commentId: string): Promise<boolean> {
    const db = this.database.db;
    const [live] = await db.select({ issueId: comment.issueId }).from(comment).where(eq(comment.id, commentId));
    if (live) return live.issueId === issueId;
    const [deleted] = await db
      .select({ issueId: activityEvent.issueId })
      .from(activityEvent)
      .where(and(eq(activityEvent.commentId, commentId), eq(activityEvent.kind, 'comment_deleted')));
    return deleted?.issueId === issueId;
  }

  /** `GET /api/issues/{idOrKey}`: the issue, its sub-issues, and the first page of its comments and Activity. */
  detail(
    userId: string,
    reference: string,
    query: { workspace_id?: string; comments_limit?: string; activity_limit?: string },
  ): Promise<IssueDetail> {
    return this.database.snapshot(async (tx) => {
      const found = await this.resolve(tx, userId, reference, query.workspace_id);
      const issueData = await this.issueIn(tx, userId, found);
      return {
        ...issueData,
        comments: await this.commentPage(tx, found, { limit: query.comments_limit }),
        activity: await this.activityPage(tx, userId, found, { limit: query.activity_limit }),
      };
    });
  }

  /** The issue as every write answers: the issue with its text and sub-issues, read now. */
  issueNow(userId: string, id: string, workspaceId: string): Promise<Issue> {
    return this.database.snapshot(async (tx) => {
      const found = await this.resolve(tx, userId, id, workspaceId);
      return this.issueIn(tx, userId, found);
    });
  }

  /** `GET /api/issues/{idOrKey}/comments`. */
  comments(
    userId: string,
    reference: string,
    query: { workspace_id?: string; limit?: string; cursor?: string },
  ): Promise<CommentPage> {
    return this.database.snapshot(async (tx) => {
      const found = await this.resolve(tx, userId, reference, query.workspace_id);
      return this.commentPage(tx, found, query);
    });
  }

  /** `GET /api/issues/{idOrKey}/activity`. */
  activity(
    userId: string,
    reference: string,
    query: { workspace_id?: string; limit?: string; cursor?: string },
  ): Promise<ActivityPage> {
    return this.database.snapshot(async (tx) => {
      const found = await this.resolve(tx, userId, reference, query.workspace_id);
      return this.activityPage(tx, userId, found, query);
    });
  }

  /**
   * The relation `relationId` of the issue `found`, as the arguments of `issue_relation.remove`, or `null` when there is
   * no such relation on it or the issue at its other end is one the caller can't see: both answer alike, so an id says
   * nothing about an issue they can't see.
   */
  relationOf(userId: string, found: ResolvedIssue, relationId: string): Promise<IssueRelationKey | null> {
    return this.database.snapshot(async (tx) => {
      const [row] = await relationRows(tx, userId, found, eq(issueRelation.id, relationId));
      return row ? { issue_id: row.issueId, related_issue_id: row.relatedIssueId, type: row.type } : null;
    });
  }

  private async issueIn(tx: Transaction, userId: string, found: ResolvedIssue): Promise<Issue> {
    const [summary] = await summaries(tx, found.workspaceId, [found.id]);
    const [row] = await tx
      .select({ description: issue.description, version: issue.descriptionVersion, creatorId: issue.creatorId })
      .from(issue)
      .where(eq(issue.id, found.id));
    if (!summary || !row) throw new NotFoundException();
    // The sub-issues are in the same project (`issue_parent_fk`), so the caller sees them as they see the parent.
    const children = await tx
      .select({ id: issue.id })
      .from(issue)
      .where(and(eq(issue.parentId, found.id), isNull(issue.deletedAt)))
      .orderBy(issue.number)
      .limit(ISSUE_API_SUB_ISSUES_MAX);
    const people = await personRefs(tx, found.workspaceId, [row.creatorId]);
    return {
      ...summary,
      creator: people.get(row.creatorId) ?? { id: row.creatorId, name: null },
      description: row.description,
      description_version: row.version,
      sub_issues: await summaries(
        tx,
        found.workspaceId,
        children.map((child) => child.id),
      ),
      relations: await relationEntries(tx, userId, found),
      reactions:
        (await reactionSummaries(tx, found.workspaceId, and(eq(reaction.issueId, found.id), onTarget(null)))).get(
          null,
        ) ?? [],
    };
  }

  private async commentPage(
    tx: Transaction,
    found: ResolvedIssue,
    query: { limit?: string | undefined; cursor?: string | undefined },
  ): Promise<CommentPage> {
    const limit = pageSize(query.limit);
    const where = [eq(comment.issueId, found.id)];
    if (query.cursor !== undefined)
      where.push(afterCursor(comment.createdAt, comment.id, decodeCursor(query.cursor, ['created_at'])));
    const rows = await tx
      .select({ ...commentColumns, createdText: sql<string>`${comment.createdAt}::text` })
      .from(comment)
      .where(and(...where))
      .orderBy(comment.createdAt, comment.id)
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: await commentViews(tx, found.workspaceId, page),
      next_cursor:
        rows.length > limit && last
          ? encodeCursor({ sort: 'created_at', order: 'asc', key: last.createdText, id: last.id })
          : null,
    };
  }

  private async activityPage(
    tx: Transaction,
    userId: string,
    found: ResolvedIssue,
    query: { limit?: string | undefined; cursor?: string | undefined },
  ): Promise<ActivityPage> {
    const limit = pageSize(query.limit);
    const where = [eq(activityEvent.issueId, found.id)];
    if (query.cursor !== undefined) {
      where.push(afterCursor(activityEvent.createdAt, activityEvent.id, decodeCursor(query.cursor, ['created_at'])));
    }
    const rows = await tx
      .select({
        id: activityEvent.id,
        kind: activityEvent.kind,
        actorId: activityEvent.actorId,
        data: activityEvent.data,
        commentId: activityEvent.commentId,
        createdAt: activityEvent.createdAt,
        createdText: sql<string>`${activityEvent.createdAt}::text`,
      })
      .from(activityEvent)
      .where(and(...where))
      .orderBy(activityEvent.createdAt, activityEvent.id)
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    // The projects a `moved` entry names, each only when the caller sees it: the pull's rule for `activity_event_ref`.
    const refs =
      page.length === 0
        ? []
        : await tx
            .select({
              eventId: activityEventRef.activityEventId,
              side: activityEventRef.side,
              number: activityEventRef.number,
              prefix: project.prefix,
            })
            .from(activityEventRef)
            .innerJoin(project, eq(project.id, activityEventRef.projectId))
            .where(
              and(
                isAnyUuid(
                  activityEventRef.activityEventId,
                  page.map((row) => row.id),
                ),
                projectVisibleTo(userId, activityEventRef.projectId),
              ),
            );
    const cycles = await rolloverCycles(tx, userId, page);
    const people = await personRefs(
      tx,
      found.workspaceId,
      page.map((row) => row.actorId),
    );
    const items: ActivityEntry[] = page.map((row) => {
      const mine = refs.filter((ref) => ref.eventId === row.id);
      const side = (name: 'from' | 'to') => {
        const ref = mine.find((candidate) => candidate.side === name);
        return ref ? keyOf(ref.prefix, ref.number) : null;
      };
      return {
        id: row.id,
        kind: row.kind,
        actor: people.get(row.actorId) ?? { id: row.actorId, name: null },
        data: row.data,
        comment_id: row.commentId,
        moved: row.kind === 'moved' ? { from: side('from'), to: side('to') } : null,
        rollover: row.kind === 'cycle_rollover' ? rolloverOf(row.data, cycles) : null,
        created_at: row.createdAt.toISOString(),
      };
    });
    const last = page.at(-1);
    return {
      items,
      next_cursor:
        rows.length > limit && last
          ? encodeCursor({ sort: 'created_at', order: 'asc', key: last.createdText, id: last.id })
          : null,
    };
  }
}

type CycleNames = ReadonlyMap<unknown, { number: number; name: string | null }>;

/** The cycles the `cycle_rollover` entries of a page name, each only when the caller sees its team, as the pull sends them. */
async function rolloverCycles(
  tx: Transaction,
  userId: string,
  entries: readonly { kind: string; data: Record<string, unknown> }[],
): Promise<CycleNames> {
  const ids = entries
    .filter((entry) => entry.kind === 'cycle_rollover')
    .flatMap((entry) => [entry.data.from, entry.data.to])
    .filter((id): id is string => typeof id === 'string');
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: cycle.id, number: cycle.number, name: cycle.name })
    .from(cycle)
    .where(and(isAnyUuid(cycle.id, ids), teamVisibleTo(userId, cycle.teamId)));
  return new Map(rows.map(({ id, ...named }) => [id, named]));
}

function rolloverOf(data: Record<string, unknown>, cycles: CycleNames): ActivityEntry['rollover'] {
  const to = cycles.get(data.to) ?? null;
  const line = cycleRolloverText(to && cycleLabel(to));
  return { from: cycles.get(data.from) ?? null, to, text: line.charAt(0).toUpperCase() + line.slice(1) };
}

const otherIssue = alias(issue, 'other_issue');
const otherProject = alias(project, 'other_project');

/**
 * The relations of an issue to issues the caller can see, oldest first, with the issue at the other end. A relation
 * to an issue in a project the caller can't see is not read at all (`projectVisibleTo`, the pull's filter), so no
 * answer holds its id, key, title or status, nor a count that would tell it is there.
 */
function relationRows(tx: Transaction, userId: string, found: ResolvedIssue, extra?: SQL) {
  return tx
    .select({
      id: issueRelation.id,
      issueId: issueRelation.issueId,
      relatedIssueId: issueRelation.relatedIssueId,
      type: issueRelation.type,
      otherId: otherIssue.id,
      number: otherIssue.number,
      title: otherIssue.title,
      status: otherIssue.status,
      prefix: otherProject.prefix,
    })
    .from(issueRelation)
    .innerJoin(
      otherIssue,
      eq(
        otherIssue.id,
        sql`case when ${issueRelation.issueId} = ${found.id} then ${issueRelation.relatedIssueId} else ${issueRelation.issueId} end`,
      ),
    )
    .innerJoin(otherProject, eq(otherProject.id, otherIssue.projectId))
    .where(
      and(
        or(eq(issueRelation.issueId, found.id), eq(issueRelation.relatedIssueId, found.id)),
        eq(otherProject.workspaceId, found.workspaceId),
        projectVisibleTo(userId, otherProject.id),
        isNull(otherIssue.deletedAt),
        extra,
      ),
    )
    .orderBy(issueRelation.createdAt, issueRelation.id)
    .limit(ISSUE_API_RELATIONS_MAX);
}

async function relationEntries(tx: Transaction, userId: string, found: ResolvedIssue): Promise<IssueRelationEntry[]> {
  const rows = await relationRows(tx, userId, found);
  return rows.flatMap((row) => {
    const type = issueRelationSide(
      { issue_id: row.issueId, related_issue_id: row.relatedIssueId, type: row.type },
      found.id,
    );
    if (type === null) return [];
    return [
      {
        id: row.id,
        type,
        issue: { id: row.otherId, key: keyOf(row.prefix, row.number), title: row.title, status: row.status },
      },
    ];
  });
}

/** Rows after the cursor in `(column, id)` order, ascending. */
function afterCursor(column: SQL | { name: string }, idColumn: SQL | { name: string }, cursor: Cursor): SQL {
  return sql`(${column}, ${idColumn}) > (${cursor.key}::timestamptz, ${cursor.id}::uuid)`;
}

/** The filters of the list query that pick whole projects. */
function projectFilters(query: IssueListQuery): SQL[] {
  const where: SQL[] = [];
  if (query.team_id) where.push(isAnyUuid(project.teamId, query.team_id.split(',')));
  if (query.project_id) where.push(isAnyUuid(project.id, query.project_id.split(',')));
  return where;
}

/**
 * A page of the issues that have every one of `words`: the same rows, order and cursor values as a page without words.
 * It is read from the caller's projects (`issuesOf`), never along an index of a page order, which holds the issues of
 * every workspace. The issues are put in order before any text is read, so the texts are read only until the page is
 * full. With words few issues have (`among`) only those are read.
 */
async function textPage(
  tx: Transaction,
  page: {
    projectIds: readonly string[];
    among: readonly string[] | null;
    where: SQL | undefined;
    sortKey: SQL;
    direction: SQL;
    words: readonly string[];
    take: number;
  },
): Promise<{ id: string; sortKey: string }[]> {
  const { projectIds, among, where, sortKey, direction, words, take } = page;
  const { rows } = await tx.execute<{ id: string; sortKey: string }>(
    sql`select ${issue.id} as "id", ${issue}."sort_key"::text as "sortKey"
      from (
        select ${issue.id}, ${sortKey} as "sort_key"
        from ${among === null ? issuesOf(projectIds) : issuesAmong(among, projectIds)}
        where ${where ?? sql`true`}
        order by ${sortKey} ${direction}, ${issue.id} ${direction}
      ) as ${issue}
      where ${textHasEvery(words)}
      order by ${issue}."sort_key" ${direction}, ${issue.id} ${direction}
      limit ${take}`,
  );
  return rows;
}

/** Whether the list has to read texts: `q`, or a content condition of the `filter` (#775). */
function looksForText({ q, filter }: IssueListQuery): boolean {
  if (q) return true;
  if (!filter) return false;
  const parsed = parseIssueFilterParam(filter);
  return !('error' in parsed) && readsContent(parsed.filter);
}

/** What of a saved view the issue list applies. */
interface View {
  readonly scope: SavedViewScope;
  readonly projectId: string | null;
  readonly teamId: string | null;
  readonly filter: IssueFilter;
}

/** The view's own conditions. Its project or team is applied with the projects, above. */
function viewFilters(userId: string, view: View, timeZone: string | undefined): SQL[] {
  const clause = issueFilterWhere(view.filter, { clock: issueFilterClock(new Date(), timeZone ?? 'UTC'), userId });
  return [...(view.scope === 'my_issues' ? [sql`${issue.assigneeId} = ${userId}`] : []), ...(clause ? [clause] : [])];
}

/** Whether a filter has a condition on the text of an issue. */
function readsContent(filter: IssueFilter): boolean {
  return issueFilterConditions(filter).some((condition) => condition.field === 'content' && 'values' in condition);
}

/** The other filters of the list query, besides the workspace and the visible projects, which the caller adds. */
function filters(userId: string, query: IssueListQuery): SQL[] {
  const list = (value: string) => value.split(',');
  const where: SQL[] = [];
  if (query.status) where.push(sql`${issue.status} = any(${sql.param(list(query.status))}::text[])`);
  if (query.priority) where.push(sql`${issue.priority} = any(${sql.param(list(query.priority))}::text[])`);
  if (query.assignee_id) {
    const wanted = list(query.assignee_id);
    const people = wanted.flatMap((value) => (value === 'none' ? [] : [value === 'me' ? userId : value]));
    const alternatives: SQL[] = [];
    if (wanted.includes('none')) alternatives.push(sql`${issue.assigneeId} is null`);
    if (people.length > 0) alternatives.push(isAnyUuid(issue.assigneeId, people));
    where.push(sql`(${sql.join(alternatives, sql` or `)})`);
  }
  if (query.label_id) {
    where.push(
      sql`exists (select 1 from ${issueLabel} where ${issueLabel.issueId} = ${issue.id} and ${isAnyUuid(issueLabel.labelId, list(query.label_id))})`,
    );
  }
  if (query.parent_id) {
    where.push(
      query.parent_id === 'none' ? sql`${issue.parentId} is null` : sql`${issue.parentId} = ${query.parent_id}`,
    );
  }
  if (query.cycle) {
    // A cycle the caller can't see (another team's) is read as one that does not exist: nothing is in it for them, and
    // an id says nothing. `current` is the running cycle of every team they see, today in UTC as the cycles are laid out.
    // Only the issues the caller sees are listed at all, so `none` is "no cycle" among those.
    if (query.cycle === 'none') where.push(sql`${issue.cycleId} is null`);
    else {
      const which =
        query.cycle === 'current'
          ? sql`${cycle.startsOn} <= ${utcDate(new Date())}::date and ${cycle.endsOn} >= ${utcDate(new Date())}::date`
          : sql`${cycle.id} = ${query.cycle}`;
      where.push(
        sql`exists (select 1 from ${cycle} where ${cycle.id} = ${issue.cycleId} and ${cycle.teamId} = ${project.teamId} and ${teamVisibleTo(userId, cycle.teamId)} and ${which})`,
      );
    }
  }
  if (query.filter) {
    // The filters v2 model (#428). The schema has checked it already; it is read again here, not trusted twice.
    const parsed = parseIssueFilterParam(query.filter);
    if ('error' in parsed) throw new BadRequestException(parsed.error);
    // "Now" and the person's calendar are worked out once, here, and bound as parameters.
    const clause = issueFilterWhere(parsed.filter, {
      clock: issueFilterClock(new Date(), query.time_zone ?? 'UTC'),
      userId,
    });
    if (clause) where.push(clause);
  }
  return where;
}
