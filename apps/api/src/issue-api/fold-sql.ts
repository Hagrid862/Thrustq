import { fold } from '@thrustq/shared';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { issue, project } from '../database/schema.js';
import { projectVisibleTo } from '../permission/visibility.js';

// The folding of the search (`fold` in `@thrustq/shared`: no case, no accents) as SQL, so the database can narrow the
// issues before the shared ranking runs over them. It only has to find every issue the ranking could find (a superset),
// never to decide a rank, so it covers the Latin letters with an accent and leaves other scripts to plain case folding.

/**
 * `from` and `to` for `translate()`: each accented Latin letter in lower case and the letter it folds to. The text is
 * lower-cased first, so the table is half as long and `translate`, which looks each character up in it, is twice as fast.
 */
function latinFoldTable(): { from: string; to: string } {
  const from: string[] = [];
  const to: string[] = [];
  for (let code = 0xc0; code <= 0x24f; code++) {
    const letter = String.fromCodePoint(code);
    // Lower case only: `lower()` has made the rest of them so.
    if (letter !== letter.toLowerCase()) continue;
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
 * `text` folded like `fold()`: translate the accented Latin letters, after lower-casing it. `translate` looks each
 * character up in a table of 300 letters, which costs a second over the text of 10,000 issues, so it runs only on a text
 * that has a character outside ASCII (nearly none of them): the check is one pass of a regular expression.
 */
export const foldSql = (text: SQLWrapper): SQL =>
  sql`(case when ${text} ~ '[^\x01-\x7f]' then translate(lower(${text}), ${table.from}, ${table.to}) else lower(${text}) end)`;

/** How many characters of a description are searched and handed to the ranking: the rest is neither. */
export const DESCRIPTION_CHARS = 50_000;

/** The searched part of a description, folded. */
export const foldedDescription = (description: SQLWrapper): SQL =>
  foldSql(sql`left(${description}, ${DESCRIPTION_CHARS})`);

/**
 * Reads of the search and the list may scan every visible text: past this a statement is cancelled, so a hostile
 * query can't keep a pooled connection (the sync and sign-in share the pool) for long. Per transaction.
 */
export const READ_TIMEOUT_MS = 5_000;

/**
 * The title and the searched part of the description of every issue of a workspace that the person sees, folded **once**, as `id`, `t` and
 * `d`. `offset 0` keeps Postgres from folding the subquery's columns again in every `like` of every word of a search:
 * the cost of a search is one fold of each text, not one per word.
 */
export const foldedTexts = (userId: string, workspaceId: string): SQL =>
  sql`(select ${issue.id} as id, ${foldSql(issue.title)} as t, ${foldedDescription(issue.description)} as d from ${issue} inner join ${project} on ${project.id} = ${issue.projectId} where ${project.workspaceId} = ${workspaceId} and ${projectVisibleTo(userId, project.id)} offset 0)`;

/** A `LIKE` pattern that matches text containing `word` (already folded), with `%`, `_` and `\` taken literally. */
export const containing = (word: string): string => `%${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/** A `LIKE` pattern that matches text starting with `word` (already folded). */
export const startingWith = (word: string): string => `${word.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
