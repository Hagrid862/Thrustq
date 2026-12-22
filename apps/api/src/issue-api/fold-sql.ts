import { type SQL, sql } from 'drizzle-orm';
import { issue, issueSearch } from '../database/schema.js';

// The SQL of the search's texts. The database narrows the issues before the shared ranking runs over them, on texts it
// keeps folded like `fold()` in `@thrustq/shared` (no case, no accents): `issue_search` and `comment_search`, written by
// triggers with `thrustq_fold` (migration 0031). It only has to find every issue the ranking could find (a superset),
// never to decide a rank, so `thrustq_fold` covers the Latin letters with an accent and leaves other scripts to plain
// case folding.

/** How many characters of a description or a comment are searched: the rest is not. The trigger of `issue_search` too. */
export const DESCRIPTION_CHARS = 50_000;

/**
 * Reads of the search and the list may scan every visible text: past this a statement is cancelled, so a hostile
 * query can't keep a pooled connection (the sync and sign-in share the pool) for long. Per transaction.
 */
export const READ_TIMEOUT_MS = 5_000;

/**
 * Every one of `words` (already folded) is in the title or the searched part of the description of the row of `issue`
 * in the query around it. The caller filters that row by workspace and visibility.
 */
export const textHasEvery = (words: readonly string[]): SQL => {
  const each = words.map(
    (word) =>
      sql`(${issueSearch.title} like ${containing(word)} or ${issueSearch.description} like ${containing(word)})`,
  );
  return sql`exists (select 1 from ${issueSearch} where ${issueSearch.issueId} = ${issue.id} and ${sql.join(each, sql` and `)})`;
};

/** A `LIKE` pattern that matches text containing `word` (already folded), with `%`, `_` and `\` taken literally. */
export const containing = (word: string): string => `%${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** A `LIKE` pattern that matches text starting with `word` (already folded). */
export const startingWith = (word: string): string => `${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
