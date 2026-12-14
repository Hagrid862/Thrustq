import { fold } from '@thrustq/shared';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';

// The folding of the search (`fold` in `@thrustq/shared`: no case, no accents) as SQL, so the database can narrow the
// issues before the shared ranking runs over them. It only has to find every issue the ranking could find (a superset),
// never to decide a rank, so it covers the Latin letters with an accent and leaves other scripts to plain case folding.

/** `from` and `to` for `translate()`: each accented Latin letter, upper and lower case, and the letter it folds to. */
function latinFoldTable(): { from: string; to: string } {
  const from: string[] = [];
  const to: string[] = [];
  for (let code = 0xc0; code <= 0x24f; code++) {
    const letter = String.fromCodePoint(code);
    const folded = fold(letter);
    // Only a letter that folds to one plain ASCII letter: `ß` and `æ` stay as they are, as in `fold`.
    if (!/^[a-z]$/.test(folded) || from.includes(letter)) continue;
    from.push(letter);
    to.push(folded);
  }
  return { from: from.join(''), to: to.join('') };
}

const table = latinFoldTable();

/**
 * `text` folded like `fold()`: translate the accented Latin letters, then lower-case it. `translate` looks each
 * character up in a table of 300 letters, which costs a second over the text of 10,000 issues, so it runs only on a text
 * that has a character outside ASCII (nearly none of them): the check is one pass of a regular expression.
 */
export const foldSql = (text: SQLWrapper): SQL =>
  sql`(case when ${text} ~ '[^\x01-\x7f]' then lower(translate(${text}, ${table.from}, ${table.to})) else lower(${text}) end)`;

/** How many characters of a description are searched and handed to the ranking: the rest is neither. */
export const DESCRIPTION_CHARS = 50_000;

/** The searched part of a description, folded. */
export const foldedDescription = (description: SQLWrapper): SQL =>
  foldSql(sql`left(${description}, ${DESCRIPTION_CHARS})`);

/**
 * Reads of the search and the list may scan every visible text: past this a statement is cancelled, so a hostile
 * query can't keep a pooled connection (the sync and sign-in share the pool) for long. Per transaction.
 */
export const READ_TIMEOUT_MS = 10_000;

/** A `LIKE` pattern that matches text containing `word` (already folded), with `%`, `_` and `\` taken literally. */
export const containing = (word: string): string => `%${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** A `LIKE` pattern that matches text starting with `word` (already folded). */
export const startingWith = (word: string): string => `${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
