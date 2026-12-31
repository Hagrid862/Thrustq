import { isIdLike, TYPO_MIN_TEXT, typoAlternatives } from '@thrustq/shared';
import { type SQL, sql } from 'drizzle-orm';
import { commentSearch, issue, issueSearch } from '../database/schema.js';
import { containing, startingWith } from './fold-sql.js';

// The SQL half of the look for typos (`typoMatch` in `@thrustq/shared`, which decides): a superset of what it can find,
// over the same folded texts as the search. `search-text.spec.ts` checks the two against each other.

/** `typoAlternatives` for PostgreSQL, at the start of a word; null when no typo of the word is forgiven. */
export function typoPattern(word: string): string | null {
  const alternatives = typoAlternatives(word, '[[:alpha:]]');
  return alternatives === null ? null : `\\m(?:${alternatives})`;
}

/**
 * Substrings one of which every text within one typo of `word` has: a typo leaves one half as it was, but for two
 * letters swapped across the middle, which is the third. They let the trigram indexes, and a cheap `like`, do most of
 * the work before the regular expression.
 */
export function typoPieces(word: string): string[] {
  const letters = [...word];
  const middle = Math.floor(letters.length / 2);
  const swapped = [...letters];
  [swapped[middle - 1], swapped[middle]] = [letters[middle] as string, letters[middle - 1] as string];
  return [letters.slice(0, middle).join(''), letters.slice(middle).join(''), swapped.join('')];
}

/** A description or comment has the word, or, when it is long enough, one a typo away. */
function inText(column: typeof issueSearch.description | typeof commentSearch.body, word: string): SQL {
  const exact = sql`${column} like ${containing(word)}`;
  const pattern = word.length >= TYPO_MIN_TEXT ? typoPattern(word) : null;
  if (pattern === null) return exact;
  const pieces = sql.join(
    typoPieces(word).map((piece) => sql`${column} like ${containing(piece)}`),
    sql` or `,
  );
  return sql`(${exact} or ((${pieces}) and ${column} ~ ${pattern}))`;
}

/** The title has the word with a typo, or is not asked: `typoPattern` is null for a word none is forgiven in. */
export function typoTitle(word: string): SQL {
  const pattern = typoPattern(word);
  return pattern === null ? sql`false` : sql`${issueSearch.title} ~ ${pattern}`;
}

/** A comment has the word, as typed or with a typo. */
export const commentHas = (word: string): SQL => inText(commentSearch.body, word);

/** One word is somewhere in the issue of the row around, as typed or with a typo (`ownTextWhere`). */
export function typoCondition(word: string): SQL {
  const pattern = typoPattern(word);
  const any: SQL[] = [
    sql`${issueSearch.title} like ${containing(word)}`,
    inText(issueSearch.description, word),
    // A comment is searched whole here: `typoMatch` reads it as it is.
    sql`exists (select 1 from ${commentSearch} where ${commentSearch.issueId} = ${issue.id} and ${commentHas(word)}
      offset 0)`,
  ];
  if (pattern !== null) any.push(sql`${issueSearch.title} ~ ${pattern}`);
  if (isIdLike(word)) {
    any.push(sql`${issue}."key" like ${startingWith(word)}`);
    any.push(sql`${issue.number}::text like ${startingWith(word)}`);
  }
  return sql`(${sql.join(any, sql` or `)})`;
}
