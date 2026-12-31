import { type AnyColumn, type SQL, sql } from 'drizzle-orm';
import { isAnyUuid, type Transaction } from '../database/database.js';
import { issue, issueSearch, project, trigramKeys } from '../database/schema.js';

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
export const READ_TIMEOUT_MS = 5_000;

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
    cross join lateral (select * from ${issue} where ${issue.projectId} = ${project.id} and ${issue.deletedAt} is null offset 0) as ${issue}`;

/**
 * A word in fewer texts of the workspace than this starts the read from them (the trigram indexes give them). With a
 * more common one the issues are read in their order, which soon finds enough. The count is of texts, of which an issue
 * has several (title, description, comments): when few issues have that many texts with a word, every visible issue is
 * read to find them (docs/guides/api.md).
 */
export const RARE_TEXTS = 5_000;

/**
 * The same `from` clause as `issuesOf`, with only those of `issueIds` that are in `projectIds`, each read by its ID.
 */
export const issuesAmong = (issueIds: readonly string[], projectIds: readonly string[]): SQL =>
  sql`unnest(${sql.param(issueIds)}::uuid[]) as "found"("id")
    cross join lateral (select * from ${issue} where ${issue.id} = "found"."id" and ${issue.deletedAt} is null offset 0) as ${issue}
    inner join ${project} on ${project.id} = ${issue.projectId} and ${isAnyUuid(project.id, projectIds)}`;

/**
 * Every one of `conditions` holds for the folded texts of the row of `issue` in the query around it. The caller takes
 * that row from the projects they can see. `offset 0` makes it a lookup of that row, never a read of every text that
 * has a word. With several conditions the description is decompressed once for all of them (`|| ''`), not once each.
 */
export function ownTextWhere(conditions: readonly SQL[], readsTwice = conditions.length > 1): SQL {
  const own = sql`${issueSearch.issueId} = ${issue.id}`;
  const all = sql.join([...conditions], sql` and `);
  if (!readsTwice) return sql`exists (select 1 from ${issueSearch} where ${own} and ${all} offset 0)`;
  return sql`exists (select 1 from (
      select ${issueSearch.title}, ${issueSearch.description} || '' as "description" from ${issueSearch}
      where ${own} offset 0
    ) as ${issueSearch} where ${all} offset 0)`;
}

const inTitleOrDescription = (word: string): SQL =>
  sql`(${issueSearch.title} like ${containing(word)} or ${issueSearch.description} like ${containing(word)})`;

/** Every one of `words` (already folded) is in the title or the searched part of the description (`ownTextWhere`). */
export const textHasEvery = (words: readonly string[]): SQL =>
  ownTextWhere(longestFirst(words).map(inTitleOrDescription));

/** How many words, the longest, are looked up in the indexes: each is another read of them. */
const PROBED_WORDS = 8;

/**
 * The words the indexes can narrow by, in the order given: those `pg_trgm` takes a trigram from. The database says
 * which, because its letters and digits are not JavaScript's (`½` is a number there and not here), and a word without
 * keys matches every row of the indexes.
 */
async function wordsWithKeys(tx: Transaction, workspaceId: string, words: readonly string[]): Promise<string[]> {
  const { rows } = await tx.execute<{ word: string }>(
    sql`select "word" from unnest(${sql.param(words)}::text[]) with ordinality as "given"("word", "at")
      where cardinality("public"."thrustq_word_keys"(${workspaceId}, "word")) > 0 order by "at"`,
  );
  return rows.map((row) => row.word);
}

/**
 * The issues with the first word of `words` that fewer than `RARE_TEXTS` texts of the workspace have, trying the longest
 * first: null when none of them is that rare, or none has a trigram. `texts` selects the ids of the issues with a
 * word, from the workspace's part of the indexes (`textsWith`).
 */
export async function issuesWithRareWord(
  tx: Transaction,
  workspaceId: string,
  words: readonly string[],
  texts: (word: string) => SQL,
): Promise<string[] | null> {
  for (const word of (await wordsWithKeys(tx, workspaceId, longestFirst(words))).slice(0, PROBED_WORDS)) {
    const { rows } = await tx.execute<{ id: string }>(sql`${texts(word)} limit ${RARE_TEXTS}`);
    if (rows.length < RARE_TEXTS) return [...new Set(rows.map((row) => row.id))];
  }
  return null;
}

/**
 * The ids of the issues whose folded `column` has `word`, among the rows of the workspace in that column's table. The
 * first condition is the one the index answers, with the keys every text that has the word has; `like` then leaves only
 * the texts that do have it.
 */
export function textsWith(
  table: { readonly issueId: AnyColumn; readonly workspaceId: AnyColumn },
  column: AnyColumn,
  workspaceId: string,
  word: string,
): SQL {
  return sql`select ${table.issueId} as "id" from ${column.table}
    where ${trigramKeys(table.workspaceId, column)} @> "public"."thrustq_word_keys"(${workspaceId}, ${word})
      and ${table.workspaceId} = ${workspaceId} and ${column} like ${containing(word)}`;
}

/** The ids of the workspace's issues with `word` in their title or the searched part of their description. */
export const titlesAndDescriptionsWith = (workspaceId: string, word: string): SQL =>
  sql`${textsWith(issueSearch, issueSearch.title, workspaceId, word)}
    union all ${textsWith(issueSearch, issueSearch.description, workspaceId, word)}`;

/** A longer word is in fewer texts, so asking for it first leaves a text sooner. The order changes no result. */
export const longestFirst = (words: readonly string[]): string[] => [...words].sort((a, b) => b.length - a.length);

/** A `LIKE` pattern that matches text containing `word` (already folded), with `%`, `_` and `\` taken literally. */
export const containing = (word: string): string => `%${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** A `LIKE` pattern that matches text starting with `word` (already folded). */
export const startingWith = (word: string): string => `${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
