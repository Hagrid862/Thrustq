// How issues are found by what a person types (F11, F12, #195, #118, #131). The pure core of the search, so the web
// app (over its local copy) and the issue endpoints of the API (#405, over the database) rank the same way: one place
// decides what matches and what comes first. It holds no store and no query: the caller finds the candidates and hands
// over their text.

/** Letters that have no decomposition into a base letter and a mark, so `normalize('NFD')` leaves them alone. */
const standalone: Record<string, string> = { ł: 'l', ø: 'o', đ: 'd' };

/**
 * Lower case without accents, for matching what someone typed against names: "ana" finds "Ána", "lodz" finds "Łódź".
 * Strips combining marks only (`\p{Mn}`): `\p{Diacritic}` would also strip a typed `^` or `` ` ``, which fold to nothing
 * and then match everything.
 */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLocaleLowerCase()
    .replace(/[łøđ]/g, (letter) => standalone[letter] ?? letter);
}

/** About how many characters of the text show before the match, and in all. */
const SNIPPET_BEFORE = 28;
const SNIPPET_WIDTH = 96;

/**
 * Folding can drop and change characters ("é" is "e", "ł" is "l", a combining mark is nothing), so a position in the
 * folded text is not one in the original. This folds the text one character at a time and keeps where each folded
 * character came from.
 */
function foldWithOrigins(text: string): { folded: string; origins: number[] } {
  let folded = '';
  const origins: number[] = [];
  let offset = 0;
  for (const char of text) {
    const part = fold(char);
    for (let i = 0; i < part.length; i++) origins.push(offset);
    folded += part;
    offset += char.length;
  }
  return { folded, origins };
}

/** Where a match is in a text: `start` is the first UTF-16 unit of it, `end` the one after the last. */
export interface MatchRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Folding one character at a time like `foldWithOrigins`, but also keeping where each folded character ends in the
 * original: a match then covers whole characters (never half of a surrogate pair), and a combining mark that folding
 * dropped ("e" and U+0301) stays inside the match of the letter before it.
 */
function foldWithSpans(text: string): { folded: string; starts: number[]; ends: number[] } {
  const { folded, origins: starts } = foldWithOrigins(text);
  const ends: number[] = new Array(starts.length);
  for (let i = starts.length - 1; i >= 0; i--) {
    const next = starts[i + 1];
    ends[i] = next === undefined ? text.length : next !== starts[i] ? next : (ends[i + 1] as number);
  }
  return { folded, starts, ends };
}

/**
 * Where the already folded `words` are in `text` (the title, or a snippet), as ranges of the original text, in order:
 * the typed "lodz" is found in "Łódź", "cafe" in "Café" written with a combining accent, and "bill" in "BILLING". Every
 * occurrence counts, and ranges that overlap or touch are one ("rework" and "work" in "Reworked"). Words are the ones
 * the search matched (`SearchNeedle`), so there are no empty words; text with no match gives `[]`. It folds the whole
 * text, so give it a title or a snippet, never a description.
 */
export function matchRanges(text: string, words: readonly string[]): MatchRange[] {
  const found: MatchRange[] = [];
  if (!text || words.length === 0) return found;
  const { folded, starts, ends } = foldWithSpans(text);
  for (const word of words) {
    if (!word) continue;
    for (let at = folded.indexOf(word); at !== -1; at = folded.indexOf(word, at + 1)) {
      found.push({ start: starts[at] as number, end: ends[at + word.length - 1] as number });
    }
  }
  found.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: MatchRange[] = [];
  for (const range of found) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      if (range.end > last.end) merged[merged.length - 1] = { start: last.start, end: range.end };
    } else {
      merged.push(range);
    }
  }
  return merged;
}

/**
 * The snippet shown under a text match of the search (#131): a short stretch of the original text around the first
 * place one of the already folded `words` is, with the whitespace of Markdown collapsed to single spaces and `…` where
 * it was cut. `foldedText` is `fold(text)` when the caller has it already. When none of the words is in it (the text
 * was folded whole to find them, here character by character, and the two can disagree) it is the start of the text.
 */
function cutSnippet(text: string, words: readonly string[], foldedText = fold(text)): string {
  // Folding keeps the length of nearly every text ("é" and "ł" are one character before and after), and then a position
  // in the folded text is one in the original. Only a text that changes length is folded character by character, which
  // costs as much as the whole text: a description may be 100,000 characters.
  const { folded, origins } =
    foldedText.length === text.length ? { folded: foldedText, origins: null } : foldWithOrigins(text);
  const origin = (index: number) => (origins ? origins[index] : index);
  const last = folded.length - 1;
  let at = -1;
  let length = 0;
  for (const word of words) {
    const index = folded.indexOf(word);
    if (index !== -1 && (at === -1 || index < at)) {
      at = index;
      length = word.length;
    }
  }
  if (at === -1) {
    return `${text.slice(0, SNIPPET_WIDTH).replace(/\s+/g, ' ').trim()}${text.length > SNIPPET_WIDTH ? '…' : ''}`;
  }

  let start = origin(Math.max(0, at - SNIPPET_BEFORE)) ?? 0;
  let end = origin(Math.min(last, at + SNIPPET_WIDTH - SNIPPET_BEFORE)) ?? text.length;
  if (at + SNIPPET_WIDTH - SNIPPET_BEFORE >= last) end = text.length;
  const matchStart = origin(at) ?? 0;
  const matchEnd = origin(Math.min(last, at + length)) ?? text.length;
  // Don't begin or end in the middle of a word, unless the match itself is that long a word.
  if (start > 0) {
    const space = text.slice(start, matchStart).search(/\s/);
    if (space !== -1) start += space + 1;
  }
  if (end < text.length) {
    const space = text.slice(Math.max(matchEnd, 0), end).search(/\s\S*$/);
    if (space !== -1) end = Math.max(matchEnd, 0) + space;
  }
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`;
}

/** A snippet and where the words are in it, for the places that mark them (the command menu, the API). */
export interface Snippet {
  readonly snippet: string;
  readonly ranges: MatchRange[];
}

/**
 * `snippetAround` with the ranges of `words` in the snippet. The ranges are found in the finished snippet, not in the
 * text: cutting collapses whitespace and adds `…`, which would move every position of the text, and a snippet is short.
 * Words of one letter are never marked in a text: `snippetAround` never looks for them either (`MIN_TEXT_WORD`).
 */
export function snippetWithRanges(text: string, words: readonly string[], foldedText = fold(text)): Snippet {
  const snippet = cutSnippet(text, words, foldedText);
  return {
    snippet,
    ranges: matchRanges(
      snippet,
      words.filter((word) => word.length >= MIN_TEXT_WORD),
    ),
  };
}

/** The snippet alone: see `snippetWithRanges`. */
export function snippetAround(text: string, words: readonly string[], foldedText = fold(text)): string {
  return cutSnippet(text, words, foldedText);
}

/** The folded text of an issue that titles and IDs are matched against. `description` is folded when a search first needs it. */
export interface SearchEntry {
  readonly prefix: string;
  readonly title: string;
  readonly titleWords: string[];
  /** The folded ID (`web-42`); empty for an issue the server hasn't numbered yet, which is found by its title only. */
  readonly key: string;
  description?: string;
}

/** `key` is the issue's ID as written (`WEB-42`), or null when it has no number yet. */
export function makeSearchEntry(title: string, prefix: string, key: string | null): SearchEntry {
  const folded = fold(title);
  return {
    prefix,
    title: folded,
    titleWords: folded.split(/[\s\p{P}]+/u).filter(Boolean),
    key: key === null ? '' : fold(key),
  };
}

/** A word needs this many characters to count in descriptions and comments: one letter is in nearly every text. */
export const MIN_TEXT_WORD = 2;

/** Titles the longer words of the query find, when its one-letter words don't: after rank 4, before the texts. */
export const FALLBACK_RANK = 4;
/** Every word is in the title or the description. */
export const TEXT_RANK = 5;
/** Every word is in the title, the description or one comment. */
export const COMMENT_RANK = 6;

/** A word that reads as an ID: `web-4`, `web-` or `42`. Other words only look in the title. */
const idLike = /^(?:[a-z]+-\d*|\d+)$/;

/** True when `text` (folded) reads as an issue ID or a part of one: `web-4`, `web-` or `42`. */
export const isIdLike = (text: string) => idLike.test(text);

const inTitle = (entry: SearchEntry, word: string) =>
  entry.title.includes(word) || (idLike.test(word) && entry.key.startsWith(word));

/**
 * How well an issue matches, lower is better, `null` when it doesn't: `0` the typed ID is this issue's, `1` it starts
 * the issue's ID (or is its number), `2` the title starts with the text, `3` every word starts a word of the title,
 * `4` every word is somewhere in the title (or starts the ID). A text of several words needs every word to match.
 * Text matches (`TEXT_RANK`, `COMMENT_RANK`) are decided by `textMatch`, below all of these.
 */
export function rankOf(
  entry: SearchEntry,
  number: string | null,
  text: string,
  words: readonly string[],
): number | null {
  if (words.length === 1 && idLike.test(text)) {
    if (entry.key === text || number === text) return 0;
    if (entry.key.startsWith(text) || number?.startsWith(text)) return 1;
  }
  if (!words.every((word) => inTitle(entry, word))) return null;
  if (entry.title.startsWith(text)) return 2;
  return words.every((word) => entry.titleWords.some((candidate) => candidate.startsWith(word))) ? 3 : 4;
}

/** What a search text means: folded, in words, and the longer words alone when a one-letter word could hide a title. */
export interface SearchNeedle {
  readonly text: string;
  readonly words: string[];
  /** The longer words of a text that also has one-letter words, else null. */
  readonly fallback: string[] | null;
  readonly fallbackText: string;
}

/** The needle of what a person typed, or null for empty text (which finds nothing). */
export function searchNeedle(typed: string): SearchNeedle | null {
  const text = fold(typed).trim();
  if (!text) return null;
  const words = text.split(/\s+/);
  // Words of one letter count in a title ("sprint 4", "plan b"), but a query with one of them must still find the title
  // that lacks it ("fix a bug" finds "Fix login bug"): the issues the whole text finds come first, then the ones the
  // longer words find, between the title ranks and the text ranks. A text of such words alone has no other words.
  const significant = words.filter((word) => word.length >= MIN_TEXT_WORD);
  const fallback = significant.length > 0 && significant.length < words.length ? significant : null;
  return { text, words, fallback, fallbackText: fallback?.join(' ') ?? '' };
}

/** The words of a search that are worth marking: one-letter words next to longer ones are in too many places. */
export const highlightWords = (needle: SearchNeedle): readonly string[] => needle.fallback ?? needle.words;

/** The rank a title or ID gives the issue (`0`–`4`, a fallback match between `4` and `5`), or null when it gives none. */
export function titleRank(entry: SearchEntry, number: string | null, needle: SearchNeedle): number | null {
  const rank = rankOf(entry, number, needle.text, needle.words);
  if (rank !== null || !needle.fallback) return rank;
  const loose = rankOf(entry, number, needle.fallbackText, needle.fallback);
  return loose === null ? null : FALLBACK_RANK + (loose + 1) / 10;
}

/** One comment's text, as written and folded. */
export interface SearchText {
  readonly text: string;
  readonly folded: string;
}

export interface TextMatch {
  readonly rank: number;
  readonly field: 'description' | 'comment';
  readonly text: string;
  readonly folded: string;
  readonly words: string[];
}

/**
 * The words of an issue's description, or of one of its comments, when no title or ID has them all (#131): `5` every
 * word is in the title or the description, `6` every word is in the title, the description or one comment (the newest
 * that has the rest). It names the text the words were found in; the snippet is cut later, for the hits that are listed
 * only, because cutting one costs more than finding the words. `comments` are the issue's, newest first, read only
 * when the description doesn't decide it.
 */
export function textMatch(
  description: string,
  entry: SearchEntry,
  words: readonly string[],
  comments: Iterable<SearchText>,
): TextMatch | null {
  // A word of one letter is no reason for a text to match, and no reason against it ("fix a bug").
  const outsideTitle = words.filter((word) => word.length >= MIN_TEXT_WORD && !inTitle(entry, word));
  if (outsideTitle.length === 0) return null;
  entry.description ??= fold(description);
  const folded = entry.description;
  const inDescription = outsideTitle.filter((word) => folded.includes(word));
  if (inDescription.length === outsideTitle.length) {
    return { rank: TEXT_RANK, field: 'description', text: description, folded, words: inDescription };
  }
  const rest = outsideTitle.filter((word) => !folded.includes(word));
  for (const comment of comments) {
    if (!rest.every((word) => comment.folded.includes(word))) continue;
    return { rank: COMMENT_RANK, field: 'comment', text: comment.text, folded: comment.folded, words: rest };
  }
  return null;
}

/** A typed word of this many letters may be one typo away from a word of a title. */
export const TYPO_MIN_TITLE = 4;
/** In a description or a comment the word has to be longer: there are far more words to be near to. */
export const TYPO_MIN_TEXT = 6;
/** No typo is looked for in a longer word: the expression grows with the square of its length. */
export const TYPO_MAX_LENGTH = 32;
/** Typos are looked for only when fewer issues than this have the words as typed. */
export const TYPO_BELOW = 10;

/** Every word is in the title, some with a typo. After every match of the words as typed. */
export const TYPO_TITLE_RANK = 7;
/** Every word is in the title or the description, some with a typo. */
export const TYPO_TEXT_RANK = 8;
/** Every word is in the title, the description or one comment, some with a typo. */
export const TYPO_COMMENT_RANK = 9;

/**
 * A regular expression for the start of a word that is `word` (folded) with at most one typo: a wrong, missing or extra
 * letter, or two neighbours swapped. Null when the word is too short or is not all letters. An extra letter is forgiven
 * from five letters on: a word of four without one of them is too little to go by. The same source works in JavaScript
 * (flag `u`, after `TYPO_BOUNDARY`) and, with `\y` and `[[:alpha:]]`, in PostgreSQL: see `typoPattern`.
 */
export function typoAlternatives(word: string, letter: string): string | null {
  const letters = [...word];
  if (letters.length < TYPO_MIN_TITLE || letters.length > TYPO_MAX_LENGTH || !/^\p{L}+$/u.test(word)) return null;
  const variants = new Set<string>([word]);
  const part = (from: number, to?: number) => letters.slice(from, to).join('');
  for (let i = 0; i < letters.length; i++) {
    // A letter missing from what was typed, then a wrong one.
    variants.add(`${part(0, i)}${letter}${part(i)}`);
    variants.add(`${part(0, i)}${letter}${part(i + 1)}`);
    if (i + 1 < letters.length) variants.add(`${part(0, i)}${letters[i + 1]}${letters[i]}${part(i + 2)}`);
    if (letters.length > TYPO_MIN_TITLE) variants.add(`${part(0, i)}${part(i + 1)}`);
  }
  return [...variants].join('|');
}

const typoExpressions = new Map<string, RegExp | null>();

function typoExpression(word: string): RegExp | null {
  let expression = typoExpressions.get(word);
  if (expression === undefined) {
    const alternatives = typoAlternatives(word, '\\p{L}');
    expression = alternatives === null ? null : new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives})`, 'u');
    if (typoExpressions.size > 100) typoExpressions.clear();
    typoExpressions.set(word, expression);
  }
  return expression;
}

/** What of `folded` answers to the typed `word`: the word itself, a near miss when `typos` allows one, or null. */
function foundAs(folded: string, word: string, typos: boolean): string | null {
  if (folded.includes(word)) return word;
  return typos ? (typoExpression(word)?.exec(folded)?.[0] ?? null) : null;
}

/** True when a search of these words can find more by forgiving a typo. */
export const canForgiveTypos = (needle: SearchNeedle): boolean =>
  needle.words.some((word) => typoExpression(word) !== null);

export interface TypoMatch {
  readonly rank: number;
  /** What of the title answered to the typed words, to mark. */
  readonly titleWords: string[];
  /** Set when some word is only in the description or a comment. */
  readonly text: TextMatch | null;
}

/**
 * `rankOf` and `textMatch` for a search with a typo, for issues they don't match. Words of one letter are left out, as
 * in a text. `comments` are the issue's, newest first, read only when title and description don't decide it.
 */
export function typoMatch(
  description: string,
  entry: SearchEntry,
  needle: SearchNeedle,
  comments: Iterable<SearchText>,
): TypoMatch | null {
  const words = needle.words.filter((word) => word.length >= MIN_TEXT_WORD);
  if (words.length === 0) return null;
  const titleWords: string[] = [];
  const outside: string[] = [];
  for (const word of words) {
    const found = inTitle(entry, word) ? word : foundAs(entry.title, word, true);
    if (found === null) outside.push(word);
    else titleWords.push(found);
  }
  if (outside.length === 0) return { rank: TYPO_TITLE_RANK, titleWords, text: null };

  const inText = (folded: string, word: string) => foundAs(folded, word, word.length >= TYPO_MIN_TEXT);
  entry.description ??= fold(description);
  const folded = entry.description;
  const inDescription: string[] = [];
  const rest: string[] = [];
  for (const word of outside) {
    const found = inText(folded, word);
    if (found === null) rest.push(word);
    else inDescription.push(found);
  }
  if (rest.length === 0) {
    const text = { rank: TYPO_TEXT_RANK, field: 'description' as const, text: description, folded };
    return { rank: TYPO_TEXT_RANK, titleWords, text: { ...text, words: inDescription } };
  }
  for (const comment of comments) {
    const found = rest.map((word) => inText(comment.folded, word));
    if (found.includes(null)) continue;
    const text = { rank: TYPO_COMMENT_RANK, field: 'comment' as const, text: comment.text, folded: comment.folded };
    return { rank: TYPO_COMMENT_RANK, titleWords, text: { ...text, words: found as string[] } };
  }
  return null;
}
