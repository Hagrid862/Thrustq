import { Injectable } from '@nestjs/common';
import {
  canForgiveTypos,
  fold,
  hasSearchFilters,
  highlightWords,
  ISSUE_FILTER_NESTED_VERSION,
  type IssueFilter,
  isIdLike,
  issueFilterClock,
  MIN_TEXT_WORD,
  makeSearchEntry,
  matchRanges,
  parseSearchQuery,
  type SearchHit,
  type SearchNeedle,
  type SearchQueryParts,
  type SearchResult,
  type SearchText,
  searchFilter,
  searchNeedle,
  snippetWithRanges,
  type TextMatch,
  TYPO_BELOW,
  TYPO_MIN_TEXT,
  textMatch,
  titleRank,
  typoMatch,
} from '@thrustq/shared';
import { and, desc, eq, type SQL, sql } from 'drizzle-orm';
import { Database, isAnyUuid, type Transaction } from '../database/database.js';
import { comment, commentSearch, issue, issueSearch, project } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { projectVisibleTo } from '../permission/visibility.js';
import { issueFilterWhere } from './filter-sql.js';
import {
  beginTextRead,
  containing,
  DESCRIPTION_CHARS,
  issuesAmong,
  issuesOf,
  issuesWithRareWord,
  longestFirst,
  ownTextWhere,
  READ_TIMEOUT_MS,
  startingWith,
  textsWith,
  titlesAndDescriptionsWith,
} from './fold-sql.js';
import { IssueReader } from './issue-reader.service.js';
import { keyOf, summaries } from './issue-views.js';
import { expensiveReads } from './read-gate.js';
import { commentHas, typoCondition, typoPieces, typoTitle } from './typo-sql.js';
import { WorkspaceCatalog } from './workspace-catalog.service.js';

/**
 * How many issues the database hands to the ranking. The ranking is the web command menu's (`@thrustq/shared`,
 * `issue-search.ts`), which scans a whole local copy; here the database first narrows the issues to the ones that
 * could match, newest-updated first, so a very common word is ranked over the 500 issues updated last.
 */
const CANDIDATES = 500;

/** The look for typos reads every visible text in the worst case: past this the search answers without it. */
const TYPO_TIMEOUT_MS = 2_000;

interface Candidate {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly number: number;
  readonly prefix: string;
  readonly updatedAt: string;
}

interface Ranked {
  readonly id: string;
  readonly rank: number;
  readonly updatedAt: string;
  readonly text: TextMatch | null;
  readonly movedFrom: string | null;
  /** What of the title answered to the words with a typo, to mark it. */
  readonly titleWords?: readonly string[];
}

/** What the typed filters (`status:done`) keep: a `where` over `issue` joined to its `project`. */
type Narrowed = SQL | undefined;

/** `where`, and the typed filters when there are some. */
const narrowed = (where: SQL, filter: Narrowed): SQL => (filter ? sql`(${where}) and ${filter}` : where);

/** The last updated of the visible issues the filters keep: a search of filters alone. */
const filteredIds = (projectIds: readonly string[], filter: SQL, limit: number): SQL =>
  sql`select ${issue.id} as id from ${issuesOf(projectIds)} where ${filter}
    order by ${issue.updatedAt} desc, ${issue.id} limit ${limit}`;

/**
 * The superset of the issues `typoMatch` can rank, newest-updated first, like `candidateIds`. `among`, the issues with a
 * piece of a long word, only narrows where the database starts from.
 */
function typoCandidateIds(
  projectIds: readonly string[],
  words: readonly string[],
  among: readonly string[] | null,
  filter: Narrowed,
): SQL {
  const [only] = words;
  // One short word: a typo of it is forgiven in a title only, and the texts that have it as typed are found already. So
  // no description or comment is read.
  const conditions =
    words.length === 1 && only !== undefined && only.length < TYPO_MIN_TEXT
      ? [typoTitle(only)]
      : longestFirst([...new Set(words)]).map(typoCondition);
  const from = among === null ? issuesOf(projectIds) : issuesAmong(among, projectIds);
  return sql`select ${issue.id} as id
    from (
      select ${issue.id}, ${issue.number}, ${issue.updatedAt},
        lower(${project.prefix} || '-' || ${issue.number}::text) as "key"
      from ${from} ${filter ? sql`where ${filter}` : sql``}
      order by ${issue.updatedAt} desc, ${issue.id}
    ) as ${issue}
    where ${ownTextWhere(conditions)}
    order by ${issue.updatedAt} desc, ${issue.id} limit ${CANDIDATES}`;
}

/** The significant words of a search, the ones a text is searched for. */
const textWords = (needle: SearchNeedle): string[] => needle.words.filter((word) => word.length >= MIN_TEXT_WORD);

/**
 * The issues of the workspace with a word of the search in a title, a description or a comment, when few texts have it:
 * null when there is no such word, and the issues are read newest-updated first. A word that reads as an ID also finds
 * keys, so it can't start the search.
 */
const issuesWithRareText = (tx: Transaction, workspaceId: string, needle: SearchNeedle): Promise<string[] | null> =>
  issuesWithRareWord(
    tx,
    workspaceId,
    needle.words.filter((word) => !isIdLike(word)),
    (word) => sql`${titlesAndDescriptionsWith(workspaceId, word)}
      union all ${textsWith(commentSearch, commentSearch.body, workspaceId, word)}`,
  );

/**
 * The SQL half of the search: ids of a superset of the issues the shared ranking can match, newest-updated first. Each
 * word is a `like` over the folded texts (`issue_search`, `comment_search`). The issues are taken from `projectIds`,
 * the ones the caller sees, and read newest first until there are enough. `among`, the issues that have a rare word,
 * only narrows where the database starts from: it changes no result.
 */
function candidateIds(
  projectIds: readonly string[],
  needle: SearchNeedle,
  among: readonly string[] | null,
  filter: Narrowed,
): SQL {
  const key = sql`lower(${project.prefix} || '-' || ${issue.number}::text)`;
  const newestFirst = sql`order by ${issue.updatedAt} desc, ${issue.id}`;
  const [only] = needle.words;
  if (needle.words.length === 1 && only !== undefined && /^[a-z]{2,5}-[0-9]{1,9}$/.test(only)) {
    // A whole key (`web-42`, or the start of one): it finds issues by key, or by the same letters in a title, and no text
    // of any other kind can have it, so no text is read.
    return sql`select ${issue.id} as id from ${issuesOf(projectIds)}
      where ${narrowed(sql`${key} like ${startingWith(only)} or lower(${issue.title}) like ${containing(only)}`, filter)}
      ${newestFirst} limit ${CANDIDATES}`;
  }
  // Words of one letter only count in a title, and a text that has longer words ignores them (`searchNeedle`).
  const significant = needle.words.filter((word) => word.length >= MIN_TEXT_WORD);
  const words = longestFirst([...new Set(significant.length > 0 ? significant : needle.words)]);
  const conditions = words.map((word) => {
    const pattern = containing(word);
    const any: SQL[] = [sql`${issueSearch.title} like ${pattern}`];
    if (word.length >= MIN_TEXT_WORD) {
      any.push(sql`${issueSearch.description} like ${pattern}`);
      // A comment is searched as far as a description. Most are shorter than that in bytes, and are not cut.
      // `offset 0`: the comments of this issue, never every comment that has the word.
      any.push(sql`exists (select 1 from ${commentSearch} where ${commentSearch.issueId} = ${issue.id}
        and ${commentSearch.body} like ${pattern}
        and (octet_length(${commentSearch.body}) <= ${DESCRIPTION_CHARS} or left(${commentSearch.body}, ${DESCRIPTION_CHARS}) like ${pattern})
        offset 0)`);
    }
    // A word that reads as an ID (`web-4`, `42`) also matches the start of the issue's key or number.
    if (isIdLike(word)) {
      any.push(sql`${issue}."key" like ${startingWith(word)}`);
      any.push(sql`${issue.number}::text like ${startingWith(word)}`);
    }
    return sql`(${sql.join(any, sql` or `)})`;
  });
  // Ordered before any text is read, so the texts are read only until there are enough.
  return sql`select ${issue.id} as id
    from (
      select ${issue.id}, ${issue.number}, ${issue.updatedAt}, ${key} as "key"
      from ${among === null ? issuesOf(projectIds) : issuesAmong(among, projectIds)}
      ${filter ? sql`where ${filter}` : sql``} ${newestFirst}
    ) as ${issue}
    where ${ownTextWhere(conditions)}
    ${newestFirst} limit ${CANDIDATES}`;
}

/**
 * `GET /api/workspaces/{workspaceId}/search?q=`: the command menu's search, over the database instead of the local
 * copy. Filters typed with the words (`status:done`) narrow what is found, and when few issues have the words as typed,
 * the ones that have them with a typo follow. The same words find the same issues in the same order: by key (`web-42`, `web-4`, `42`, an old key too), then
 * by words of the title, then of the description, then of a comment, with the snippet around a text match. The caller
 * sees only issues of projects they can see, through the sync pull's own filter.
 */
/** PostgreSQL's `query_canceled`, what a `statement_timeout` raises; Drizzle keeps it as the cause. */
const isCanceled = (error: unknown): boolean => {
  const { code, cause } = (error ?? {}) as { code?: unknown; cause?: unknown };
  return code === '57014' || (cause !== undefined && isCanceled(cause));
};

@Injectable()
export class IssueSearch {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly reader: IssueReader,
    private readonly catalog: WorkspaceCatalog,
  ) {}

  search(userId: string, workspaceId: string, text: string, limit: number): Promise<SearchResult> {
    return expensiveReads.run(userId, () => this.searchNow(userId, workspaceId, text, limit));
  }

  private async searchNow(userId: string, workspaceId: string, text: string, limit: number): Promise<SearchResult> {
    const actor: Actor = { userId, workspaceId };
    const typed = parseSearchQuery(text);
    const filter = await this.filterOf(userId, workspaceId, typed);
    return this.database.snapshot(async (tx) => {
      await beginTextRead(tx);
      await this.permissions.assertMember(tx, actor);
      const needle = searchNeedle(typed.text);
      if (!needle && !filter) return { items: [] };
      const projectIds = await this.visibleProjects(tx, userId, workspaceId);
      if (!needle) {
        const { rows } = await tx.execute<{ id: string }>(filteredIds(projectIds, filter as SQL, limit));
        const listed = rows.map((row) => ({ id: row.id, rank: 0, updatedAt: '', text: null, movedFrom: null }));
        return { items: await this.hits(tx, workspaceId, listed, []) };
      }

      const among = await issuesWithRareText(tx, workspaceId, needle);
      const candidates = await this.candidates(tx, candidateIds(projectIds, needle, among, filter));
      const ranked = await this.rank(tx, candidates, needle);
      await this.addOldKey(tx, userId, workspaceId, needle, projectIds, filter, ranked);
      if (ranked.length < TYPO_BELOW && canForgiveTypos(needle)) {
        ranked.push(...(await this.rankTypos(tx, workspaceId, projectIds, needle, filter, ranked)));
      }
      ranked.sort(
        (a, b) =>
          a.rank - b.rank ||
          (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0) ||
          (a.id < b.id ? -1 : 1),
      );
      return { items: await this.hits(tx, workspaceId, ranked.slice(0, limit), highlightWords(needle)) };
    });
  }

  /**
   * The `where` of the filters typed with the search, their names read against the lists the caller can see
   * (`WorkspaceCatalog`): a name they can't see is a name nobody has. Undefined when none was typed.
   */
  private async filterOf(userId: string, workspaceId: string, typed: SearchQueryParts): Promise<Narrowed> {
    if (!hasSearchFilters(typed)) return undefined;
    // One after another: a search holds one connection of the pool at a time.
    const { members } = await this.catalog.members(userId, workspaceId);
    const { labels } = await this.catalog.labels(userId, workspaceId);
    const { projects } = await this.catalog.projects(userId, workspaceId);
    const { team_statuses: teamStatuses } = await this.catalog.statuses(userId, workspaceId);
    const group = searchFilter(typed, {
      userId,
      members: members.map((member) => ({ id: member.user_id, name: member.name ?? '', email: member.email })),
      labels,
      projects,
      teamStatuses,
    });
    if (!group) return undefined;
    const filter: IssueFilter = { version: ISSUE_FILTER_NESTED_VERSION, ...group };
    return issueFilterWhere(filter, { clock: issueFilterClock(new Date(), 'UTC'), userId });
  }

  private async visibleProjects(tx: Transaction, userId: string, workspaceId: string): Promise<string[]> {
    const visible = await tx
      .select({ id: project.id })
      .from(project)
      .where(and(eq(project.workspaceId, workspaceId), projectVisibleTo(userId, project.id)));
    return visible.map((row) => row.id);
  }

  private async hits(
    tx: Transaction,
    workspaceId: string,
    top: readonly Ranked[],
    marked: readonly string[],
  ): Promise<SearchHit[]> {
    const found = await summaries(
      tx,
      workspaceId,
      top.map((hit) => hit.id),
    );
    const byId = new Map(found.map((entry) => [entry.id, entry]));
    return top.flatMap((hit): SearchHit[] => {
      const summary = byId.get(hit.id);
      if (!summary) return [];
      const titleRanges =
        hit.movedFrom || marked.length === 0
          ? undefined
          : matchRanges(summary.title, [...marked, ...(hit.titleWords ?? [])]);
      return [
        {
          issue: summary,
          ...(titleRanges && { title_ranges: titleRanges }),
          match: hit.text
            ? { field: hit.text.field, ...snippetWithRanges(hit.text.text, hit.text.words, hit.text.folded) }
            : null,
          moved_from: hit.movedFrom,
        },
      ];
    });
  }

  /**
   * The issues the words find with a typo, after the ones found as typed (`ranked`, left out). Bounded on its own: when
   * the database takes too long, the search answers with what it has.
   */
  private async rankTypos(
    tx: Transaction,
    workspaceId: string,
    projectIds: readonly string[],
    needle: SearchNeedle,
    filter: Narrowed,
    ranked: readonly Ranked[],
  ): Promise<Ranked[]> {
    const words = textWords(needle);
    try {
      // A savepoint: a cancelled statement rolls back to it, with its timeout, and the transaction goes on.
      return await tx.transaction(async (inner) => {
        const shorter = String(TYPO_TIMEOUT_MS);
        await inner.execute(sql`select set_config('statement_timeout', ${shorter}, true)`);
        const among = await issuesWithRareWord(
          inner,
          workspaceId,
          words.filter((word) => word.length >= TYPO_MIN_TEXT && !isIdLike(word)),
          (word) =>
            sql.join(
              typoPieces(word).map(
                (piece) => sql`${titlesAndDescriptionsWith(workspaceId, piece)}
                  union all ${textsWith(commentSearch, commentSearch.body, workspaceId, piece)}`,
              ),
              sql` union all `,
            ),
        );
        const listed = new Set(ranked.map((hit) => hit.id));
        const read = await this.candidates(inner, typoCandidateIds(projectIds, words, among, filter));
        const candidates = read.filter((candidate) => !listed.has(candidate.id));
        const comments = await this.commentsOf(
          inner,
          candidates.map((candidate) => candidate.id),
          words.map(commentHas),
          // As far as the search of the words as typed goes.
          DESCRIPTION_CHARS,
        );
        const found = candidates.flatMap((candidate): Ranked[] => {
          const entry = makeSearchEntry(candidate.title, candidate.prefix, keyOf(candidate.prefix, candidate.number));
          const match = typoMatch(candidate.description, entry, needle, comments.get(candidate.id) ?? []);
          if (!match) return [];
          const { rank, text, titleWords } = match;
          return [{ id: candidate.id, rank, updatedAt: candidate.updatedAt, text, movedFrom: null, titleWords }];
        });
        await inner.execute(sql`select set_config('statement_timeout', ${String(READ_TIMEOUT_MS)}, true)`);
        return found;
      });
    } catch (error) {
      if (isCanceled(error)) return [];
      throw error;
    }
  }

  /** The issues of the ids `found` selects, with the texts the ranking reads. */
  private async candidates(tx: Transaction, found: SQL): Promise<Candidate[]> {
    const { rows: ids } = await tx.execute<{ id: string }>(found);
    const rows = await tx
      .select({
        id: issue.id,
        title: issue.title,
        description: sql<string>`left(${issue.description}, ${DESCRIPTION_CHARS})`,
        number: issue.number,
        prefix: project.prefix,
        updatedAt: issue.updatedAt,
      })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      // In no order: the ranking has its own.
      .where(
        isAnyUuid(
          issue.id,
          ids.map((row) => row.id),
        ),
      );
    return rows.map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }));
  }

  /** The title and key ranks first; the description for the rest; then the comments of what is still undecided. */
  private async rank(tx: Transaction, candidates: readonly Candidate[], needle: SearchNeedle): Promise<Ranked[]> {
    const ranked: Ranked[] = [];
    const undecided: { candidate: Candidate; entry: ReturnType<typeof makeSearchEntry> }[] = [];
    for (const candidate of candidates) {
      const entry = makeSearchEntry(candidate.title, candidate.prefix, keyOf(candidate.prefix, candidate.number));
      const rank = titleRank(entry, String(candidate.number), needle);
      if (rank !== null) {
        ranked.push({ id: candidate.id, rank, updatedAt: candidate.updatedAt, text: null, movedFrom: null });
        continue;
      }
      const text = textMatch(candidate.description, entry, needle.words, []);
      if (text)
        ranked.push({ id: candidate.id, rank: text.rank, updatedAt: candidate.updatedAt, text, movedFrom: null });
      else undecided.push({ candidate, entry });
    }
    const commentsByIssue = await this.commentsOf(
      tx,
      undecided.map((entry) => entry.candidate.id),
      textWords(needle).map((word) => sql`${commentSearch.body} like ${containing(word)}`),
    );
    for (const { candidate, entry } of undecided) {
      const comments = commentsByIssue.get(candidate.id);
      if (!comments) continue;
      const text = textMatch(candidate.description, entry, needle.words, comments);
      if (text)
        ranked.push({ id: candidate.id, rank: text.rank, updatedAt: candidate.updatedAt, text, movedFrom: null });
    }
    return ranked;
  }

  /** The comments of `ids` that meet any of `words`, newest first, folded: all the ranking needs of them. */
  private async commentsOf(
    tx: Transaction,
    ids: readonly string[],
    words: readonly SQL[],
    searched = Number.POSITIVE_INFINITY,
  ): Promise<Map<string, SearchText[]>> {
    const byIssue = new Map<string, SearchText[]>();
    if (ids.length === 0 || words.length === 0) return byIssue;
    const any = sql.join([...words], sql` or `);
    const rows = await tx
      .select({ issueId: comment.issueId, body: comment.body })
      .from(comment)
      .where(
        and(
          isAnyUuid(comment.issueId, ids),
          // `offset 0`: the folded text of this comment, never every comment that has a word.
          sql`exists (select 1 from ${commentSearch} where ${commentSearch.commentId} = ${comment.id} and (${any}) offset 0)`,
        ),
      )
      .orderBy(desc(comment.createdAt), desc(comment.id));
    for (const row of rows) {
      const list = byIssue.get(row.issueId) ?? [];
      const text = row.body.slice(0, searched);
      list.push({ text, folded: fold(text) });
      byIssue.set(row.issueId, list);
    }
    return byIssue;
  }

  /**
   * A whole key typed (`web-9`) finds its issue on top, also when the 500 candidates left it out, and for an old key
   * of an issue that moved it says which one it was.
   */
  private async addOldKey(
    tx: Transaction,
    userId: string,
    workspaceId: string,
    needle: SearchNeedle,
    projectIds: readonly string[],
    filter: Narrowed,
    ranked: Ranked[],
  ): Promise<void> {
    if (needle.words.length !== 1 || !/^[a-z]{2,5}-[0-9]{1,9}$/.test(needle.text)) return;
    const found = await this.reader.resolve(tx, userId, needle.text, workspaceId).catch(() => null);
    if (!found) return;
    if (filter) {
      const { rows } = await tx.execute(
        sql`select 1 from ${issuesOf(projectIds)} where ${issue.id} = ${found.id} and ${filter}`,
      );
      if (rows.length === 0) return;
    }
    const existing = ranked.findIndex((hit) => hit.id === found.id);
    if (existing >= 0) {
      if (!found.movedFrom) return;
      const hit = ranked[existing] as Ranked;
      ranked[existing] = { ...hit, rank: 0, text: null, movedFrom: found.movedFrom };
      return;
    }
    // Not among the candidates: a key such as `web-1` is in the text of more than 500 issues, and the one it names
    // belongs on top all the same.
    const [summary] = await summaries(tx, workspaceId, [found.id]);
    if (summary)
      ranked.push({ id: found.id, rank: 0, updatedAt: summary.updated_at, text: null, movedFrom: found.movedFrom });
  }
}
