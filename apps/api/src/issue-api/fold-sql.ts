import { type SQL, sql } from 'drizzle-orm';
import { isAnyUuid, type Transaction } from '../database/database.js';
import { issue, issueSearch, project } from '../database/schema.js';

// The SQL of the search's texts. The database narrows the issues before the shared ranking runs over them, on texts it
// keeps folded like `fold()` in `@thrustq/shared` (no case, no accents): `issue_search` and `comment_search`, written by
// triggers with `thrustq_fold` (migration 0031). It only has to find every issue the ranking could find (a superset),
// never to decide a rank, so `thrustq_fold` covers the Latin letters with an accent and leaves other scripts to plain
// case folding.

/** How many characters of a description or a comment are searched: the rest is not. The trigger of `issue_search` too. */
export const DESCRIPTION_CHARS = 50_000;

/**
 * Reads of the search and the list may scan every text the caller sees: past this a statement is cancelled, so a
 * hostile query can't keep a pooled connection (the sync and sign-in share the pool) for long. Per transaction.
 */
const READ_TIMEOUT_MS = 5_000;

/**
 * The settings of a transaction that looks for words. What it takes must follow from what the caller can see and not
 * from what else the database holds, so every row is reached from the caller's projects (`issuesOf`), through an index.
 * `enable_seqscan` keeps the planner from reading a whole table instead, which it prefers when the rows asked for are
 * most of it. JIT would spend longer compiling these statements than running them.
 */
export async function beginTextRead(tx: Transaction): Promise<void> {
  await tx.execute(sql`select set_config('statement_timeout', ${String(READ_TIMEOUT_MS)}, true),
    set_config('enable_seqscan', 'off', true), set_config('jit', 'off', true)`);
}

/**
 * A `from` clause with the issues of `projectIds` under the names `project` and `issue`. `offset 0` keeps the planner
 * from flattening it: each project's issues are read by the project, whatever the rest of the statement asks of them.
 */
export const issuesOf = (projectIds: readonly string[]): SQL =>
  sql`(select * from ${project} where ${isAnyUuid(project.id, projectIds)}) as ${project}
    cross join lateral (select * from ${issue} where ${issue.projectId} = ${project.id} offset 0) as ${issue}`;

/**
 * Every one of `conditions` holds for the folded texts of the row of `issue` in the query around it. The caller takes
 * that row from the projects they can see. `offset 0` makes it a lookup of that row, never a read of every text that
 * has a word. With several conditions the description is decompressed once for all of them (`|| ''`), not once each.
 */
export function ownTextWhere(conditions: readonly SQL[]): SQL {
  const own = sql`${issueSearch.issueId} = ${issue.id}`;
  const all = sql.join([...conditions], sql` and `);
  if (conditions.length === 1) return sql`exists (select 1 from ${issueSearch} where ${own} and ${all} offset 0)`;
  return sql`exists (select 1 from (
      select ${issueSearch.title}, ${issueSearch.description} || '' as "description" from ${issueSearch}
      where ${own} offset 0
    ) as ${issueSearch} where ${all} offset 0)`;
}

/** Every one of `words` (already folded) is in the title or the searched part of the description (`ownTextWhere`). */
export const textHasEvery = (words: readonly string[]): SQL =>
  ownTextWhere(
    longestFirst(words).map(
      (word) =>
        sql`(${issueSearch.title} like ${containing(word)} or ${issueSearch.description} like ${containing(word)})`,
    ),
  );

/** A longer word is in fewer texts, so asking for it first leaves a text sooner. The order changes no result. */
export const longestFirst = (words: readonly string[]): string[] => [...words].sort((a, b) => b.length - a.length);

/** A `LIKE` pattern that matches text containing `word` (already folded), with `%`, `_` and `\` taken literally. */
export const containing = (word: string): string => `%${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** A `LIKE` pattern that matches text starting with `word` (already folded). */
export const startingWith = (word: string): string => `${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
