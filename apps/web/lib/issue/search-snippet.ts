/**
 * The snippet shown under a text match of the search (#131): a short stretch of the original text around the first
 * place one of the words is, with the whitespace of Markdown collapsed to single spaces and `…` where it was cut.
 */
import { fold } from '../fold';

/** About how many characters of the text show before the match, and in all. */
const BEFORE = 28;
const WIDTH = 96;

/**
 * Folding drops and changes characters ("é" is "e", "ł" is "l", a combining mark is nothing), so a position in the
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

/**
 * The snippet of `text` around the earliest of the already folded `words`. When none of them is in it (the text was
 * folded whole to find them, here character by character, and the two can disagree) it is the start of the text.
 */
export function snippetAround(text: string, words: readonly string[]): string {
  const { folded, origins } = foldWithOrigins(text);
  let at = -1;
  let length = 0;
  for (const word of words) {
    const index = folded.indexOf(word);
    if (index !== -1 && (at === -1 || index < at)) {
      at = index;
      length = word.length;
    }
  }
  if (at === -1) return `${text.slice(0, WIDTH).replace(/\s+/g, ' ').trim()}${text.length > WIDTH ? '…' : ''}`;

  let start = origins[Math.max(0, at - BEFORE)] ?? 0;
  let end = origins[Math.min(origins.length - 1, at + WIDTH - BEFORE)] ?? text.length;
  if (at + WIDTH - BEFORE >= origins.length - 1) end = text.length;
  const matchStart = origins[at] ?? 0;
  const matchEnd = origins[Math.min(origins.length - 1, at + length)] ?? text.length;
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
