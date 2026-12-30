/**
 * The text side of the `@` picker of the Markdown editor (`components/markdown-editor.tsx`; P8, P9, #438), without the
 * DOM: where a mention is being typed, who matches, and the one edit that puts `[@Name](mention:<user id>)` in.
 */
import { formatMention } from '@thrustq/shared';
import { inCode } from './editor/triggers';
import { fold } from './fold';
import type { Edit, Selection } from './markdown-editing';

/** A person the picker can offer: the people who can see the issue (P8). */
export type MentionPerson = { id: string; name: string; email?: string };

/** A mention being typed: `start` is the offset of the `@`, `query` the text between it and the caret. */
export type MentionQuery = { start: number; query: string };

/** The longest query: a name with a space or two. Past it the `@` is plain text, so a stray `@` doesn't keep a list open. */
export const MENTION_QUERY_MAX = 40;

/** How many people the list shows at once; typing narrows it. */
export const MENTION_LIST_MAX = 8;

/** What may stand right before the `@`: nothing (the start of the text), white space or an opening bracket or quote. */
const beforeAt = /^[\s([{"'“‘]$/;

/** Characters that end a query: a new line, a second `@` or the brackets of a link. */
const endsQuery = /[\n\r@[\]()]/;

/**
 * The mention the caret is in, or `null`. It is worked out from the text and the caret alone (not from the keys), so
 * paste, undo, a moved caret and an input method give the same answer:
 *
 * - the `@` is at the start of a line or follows white space or an opening bracket, so `ada@acme.dev` is an e-mail;
 * - the query is what lies between the `@` and the caret, on one line, up to {@link MENTION_QUERY_MAX} characters, with
 *   no `@` or bracket in it. It may hold spaces ("Ada Lo" finds Ada Lovelace) but not start with one, so "@ " is a
 *   plain `@`, and "meet @ noon" is not a mention;
 * - an `@` in code (a code span or a fenced block) is not a mention;
 * - a selection (not a bare caret) is not a mention.
 */
export function mentionQueryAt(text: string, { start: caret, end }: Selection): MentionQuery | null {
  if (caret !== end) return null;
  const lowest = Math.max(0, caret - MENTION_QUERY_MAX - 1);
  for (let index = caret - 1; index >= lowest; index--) {
    const char = text[index] ?? '';
    if (char === '@') {
      const before = index === 0 ? '' : (text[index - 1] ?? '');
      if (before !== '' && !beforeAt.test(before)) return null;
      const query = text.slice(index + 1, caret);
      if (query.length > MENTION_QUERY_MAX || /^\s/.test(query) || /\s{2}/.test(query)) return null;
      // The caret is inside the label of a mention that is already there: a new link would nest in the old one.
      if (/^(?:\\.|[^[\]\\\n])*\]\(mention:/.test(text.slice(caret, caret + 400))) return null;
      if (inCode(text, index)) return null;
      return { start: index, query };
    }
    if (endsQuery.test(char)) return null;
  }
  return null;
}

/**
 * The people a query finds, best first: whose name starts with it, then a word of the name, then the name anywhere, then
 * the e-mail. Case and accents don't matter (`fold`). Keeps the order given (by name) within a rank. An empty query finds
 * everybody. At most `limit` people.
 */
export function matchMentionPeople(
  people: readonly MentionPerson[],
  query: string,
  limit = MENTION_LIST_MAX,
): MentionPerson[] {
  const needle = fold(query.trimStart());
  const ranked: { person: MentionPerson; rank: number; order: number }[] = [];
  people.forEach((person, order) => {
    const name = fold(person.name);
    let rank = 0;
    if (needle) {
      if (name.startsWith(needle)) rank = 1;
      else if (name.split(/\s+/).some((word) => word.startsWith(needle))) rank = 2;
      else if (name.includes(needle)) rank = 3;
      else if (person.email && fold(person.email).includes(needle)) rank = 4;
      else return;
    }
    ranked.push({ person, rank, order });
  });
  ranked.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return ranked.slice(0, limit).map((entry) => entry.person);
}

/**
 * Puts the mention of `person` where `@query` was: `[@Name](mention:<user id>)` and a space after it (none when white
 * space follows already), the caret after them. One `Edit`, so the editor applies it as a single undo step.
 */
export function mentionEdit(text: string, mention: MentionQuery, caret: number, person: MentionPerson): Edit {
  const next = text[caret];
  const space = next === undefined || !/\s/.test(next) ? ' ' : '';
  const insert = `${formatMention(person.name, person.id)}${space}`;
  const end = mention.start + insert.length;
  return { start: mention.start, end: caret, insert, selection: { start: end, end } };
}
