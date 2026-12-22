import { Injectable } from '@nestjs/common';
import {
  fold,
  isIdLike,
  MIN_TEXT_WORD,
  makeSearchEntry,
  type SearchHit,
  type SearchNeedle,
  type SearchResult,
  type SearchText,
  searchNeedle,
  snippetWithRanges,
  type TextMatch,
  textMatch,
  titleRank,
} from '@thrustq/shared';
import { and, desc, eq, type SQL, sql } from 'drizzle-orm';
import { Database, isAnyUuid, type Transaction } from '../database/database.js';
import { comment, commentSearch, issue, issueSearch, project } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { projectVisibleTo } from '../permission/visibility.js';
import { containing, DESCRIPTION_CHARS, READ_TIMEOUT_MS, startingWith } from './fold-sql.js';
import { IssueReader } from './issue-reader.service.js';
import { keyOf, summaries } from './issue-views.js';
import { expensiveReads } from './read-gate.js';

/**
 * How many issues the database hands to the ranking. The ranking is the web command menu's (`@thrustq/shared`,
 * `issue-search.ts`), which scans a whole local copy; here the database first narrows the issues to the ones that
 * could match, newest-updated first, so a very common word is ranked over the 500 issues updated last.
 */
const CANDIDATES = 500;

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
}

/**
 * A word that fewer issue and comment texts than this have starts the search from them (the trigram indexes give
 * them). With a more common word the issues are read newest-updated first, which finds 500 soon.
 */
export const RARE_TEXTS = 5_000;

/** The issues with `word` (folded) in their title, the searched part of their description or a comment. */
function issuesWith(word: string): SQL {
  const pattern = containing(word);
  return sql`select ${issueSearch.issueId} from ${issueSearch}
      where ${issueSearch.title} like ${pattern} or ${issueSearch.description} like ${pattern}
    union all select ${commentSearch.issueId} from ${commentSearch} where ${commentSearch.body} like ${pattern}`;
}

/**
 * The longest word of the search that only texts can have, when few have it: null otherwise. A word that reads as an
 * ID also finds keys, and a word under three letters has no trigram, so neither can start the search. The count is of
 * every workspace's texts and stops at `RARE_TEXTS`: it only chooses how the same issues are found.
 */
async function rareWord(tx: Transaction, needle: SearchNeedle): Promise<string | null> {
  const [word] = needle.words
    .filter((entry) => entry.length >= 3 && !isIdLike(entry))
    .sort((a, b) => b.length - a.length);
  if (word === undefined) return null;
  const { rows } = await tx.execute<{ count: number }>(
    sql`select count(*)::int as count from (${issuesWith(word)} limit ${RARE_TEXTS}) as texts`,
  );
  return (rows[0]?.count ?? RARE_TEXTS) < RARE_TEXTS ? word : null;
}

/**
 * The SQL half of the search: ids of a superset of the issues the shared ranking can match, newest-updated first. Each
 * word is a `like` over the folded texts (`issue_search`, `comment_search`). `rare` is a word of the search that only
 * narrows where the database starts from: it changes no result.
 */
function candidateIds(userId: string, workspaceId: string, needle: SearchNeedle, rare: string | null): SQL {
  const visible = sql`${project.workspaceId} = ${workspaceId} and ${projectVisibleTo(userId, project.id)}`;
  const visibleIssues = sql`${issue} inner join ${project} on ${project.id} = ${issue.projectId}`;
  const keyOfRow = sql`lower(${project.prefix} || '-' || ${issue.number}::text)`;
  const [only] = needle.words;
  if (needle.words.length === 1 && only !== undefined && /^[a-z]{2,5}-[0-9]{1,9}$/.test(only)) {
    // A whole key (`web-42`, or the start of one): it finds issues by key, or by the same letters in a title, and no text
    // of any other kind can have it, so no text is read.
    return sql`select ${issue.id} as id from ${visibleIssues}
      where ${visible} and (${keyOfRow} like ${startingWith(only)} or lower(${issue.title}) like ${containing(only)})
      order by ${issue.updatedAt} desc, ${issue.id} limit ${CANDIDATES}`;
  }
  // Words of one letter only count in a title, and a text that has longer words ignores them (`searchNeedle`).
  const significant = needle.words.filter((word) => word.length >= MIN_TEXT_WORD);
  const words = [...new Set(significant.length > 0 ? significant : needle.words)];
  const conditions = words.map((word) => {
    const pattern = containing(word);
    const any: SQL[] = [sql`${issueSearch.title} like ${pattern}`];
    if (word.length >= MIN_TEXT_WORD) {
      any.push(sql`${issueSearch.description} like ${pattern}`);
      // A comment is searched as far as a description. Most are shorter than that in bytes, and are not cut.
      any.push(sql`exists (select 1 from ${commentSearch} where ${commentSearch.issueId} = ${issue.id}
        and ${commentSearch.body} like ${pattern}
        and (octet_length(${commentSearch.body}) <= ${DESCRIPTION_CHARS} or left(${commentSearch.body}, ${DESCRIPTION_CHARS}) like ${pattern}))`);
    }
    // A word that reads as an ID (`web-4`, `42`) also matches the start of the issue's key or number.
    if (isIdLike(word)) {
      any.push(sql`${keyOfRow} like ${startingWith(word)}`);
      any.push(sql`${issue.number}::text like ${startingWith(word)}`);
    }
    return sql`(${sql.join(any, sql` or `)})`;
  });
  if (rare !== null) conditions.push(sql`${issue.id} in (${issuesWith(rare)})`);
  return sql`select ${issue.id} as id from ${visibleIssues}
    inner join ${issueSearch} on ${issueSearch.issueId} = ${issue.id}
    where ${visible} and ${sql.join(conditions, sql` and `)}
    order by ${issue.updatedAt} desc, ${issue.id} limit ${CANDIDATES}`;
}

/**
 * `GET /api/workspaces/{workspaceId}/search?q=`: the command menu's search, over the database instead of the local
 * copy. The same words find the same issues in the same order: by key (`web-42`, `web-4`, `42`, an old key too), then
 * by words of the title, then of the description, then of a comment, with the snippet around a text match. The caller
 * sees only issues of projects they can see, through the sync pull's own filter.
 */
@Injectable()
export class IssueSearch {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly reader: IssueReader,
  ) {}

  search(userId: string, workspaceId: string, text: string, limit: number): Promise<SearchResult> {
    return expensiveReads.run(userId, () => this.searchNow(userId, workspaceId, text, limit));
  }

  private searchNow(userId: string, workspaceId: string, text: string, limit: number): Promise<SearchResult> {
    const actor: Actor = { userId, workspaceId };
    return this.database.snapshot(async (tx) => {
      await tx.execute(sql`select set_config('statement_timeout', ${String(READ_TIMEOUT_MS)}, true)`);
      await this.permissions.assertMember(tx, actor);
      const needle = searchNeedle(text);
      if (!needle) return { items: [] };

      const candidates = await this.candidates(tx, userId, workspaceId, needle);
      const ranked = await this.rank(tx, candidates, needle);
      await this.addOldKey(tx, userId, workspaceId, needle, ranked);
      ranked.sort(
        (a, b) =>
          a.rank - b.rank ||
          (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0) ||
          (a.id < b.id ? -1 : 1),
      );
      const top = ranked.slice(0, limit);
      const found = await summaries(
        tx,
        workspaceId,
        top.map((hit) => hit.id),
      );
      const byId = new Map(found.map((entry) => [entry.id, entry]));
      return {
        items: top.flatMap((hit): SearchHit[] => {
          const summary = byId.get(hit.id);
          if (!summary) return [];
          return [
            {
              issue: summary,
              match: hit.text
                ? { field: hit.text.field, ...snippetWithRanges(hit.text.text, hit.text.words, hit.text.folded) }
                : null,
              moved_from: hit.movedFrom,
            },
          ];
        }),
      };
    });
  }

  private async candidates(
    tx: Transaction,
    userId: string,
    workspaceId: string,
    needle: SearchNeedle,
  ): Promise<Candidate[]> {
    const rare = await rareWord(tx, needle);
    const { rows: found } = await tx.execute<{ id: string }>(candidateIds(userId, workspaceId, needle, rare));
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
      .where(
        isAnyUuid(
          issue.id,
          found.map((row) => row.id),
        ),
      )
      .orderBy(desc(issue.updatedAt), issue.id);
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
      needle,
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

  /** The comments of `ids` that have any word of the search, newest first, folded: all the ranking needs of them. */
  private async commentsOf(
    tx: Transaction,
    ids: readonly string[],
    needle: SearchNeedle,
  ): Promise<Map<string, SearchText[]>> {
    const words = needle.words.filter((word) => word.length >= MIN_TEXT_WORD);
    const byIssue = new Map<string, SearchText[]>();
    if (ids.length === 0 || words.length === 0) return byIssue;
    const rows = await tx
      .select({ issueId: comment.issueId, body: comment.body })
      .from(comment)
      .innerJoin(commentSearch, eq(commentSearch.commentId, comment.id))
      .where(
        and(
          isAnyUuid(comment.issueId, ids),
          sql`(${sql.join(
            words.map((word) => sql`${commentSearch.body} like ${containing(word)}`),
            sql` or `,
          )})`,
        ),
      )
      .orderBy(desc(comment.createdAt), desc(comment.id));
    for (const row of rows) {
      const list = byIssue.get(row.issueId) ?? [];
      list.push({ text: row.body, folded: fold(row.body) });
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
    ranked: Ranked[],
  ): Promise<void> {
    if (needle.words.length !== 1 || !/^[a-z]{2,5}-[0-9]{1,9}$/.test(needle.text)) return;
    const found = await this.reader.resolve(tx, userId, needle.text, workspaceId).catch(() => null);
    if (!found) return;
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
