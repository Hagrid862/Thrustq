// Mentions (docs/roadmap-post-mvp.md, decisions P8 and P9): a mention is stored in Markdown as
// `[@Name](mention:<user id>)` and shown with the person's current name, so the name in the text is only what the
// writer saw. This file finds mentions in stored Markdown, for the API (who to tell) and for the web (what to show).
//
// It is a small reader of Markdown, not a parser that makes a tree, so `packages/shared` keeps zod as its only
// dependency and any text is read in about one pass. It has to agree with the renderer: a person the page shows as
// mentioned is told, and nobody else. So it follows CommonMark and GFM wherever they decide whether a
// `[@Name](mention:<id>)` is a link the page shows: blocks (mention-blocks.ts) and then, in each, code spans, raw
// HTML, images, links inside links and backslashes. `apps/web/lib/markdown/mention-agreement.test.ts` compares the two.

import { literalReader } from './mention-autolink.js';
import { labelKey, readBlocks } from './mention-blocks.js';
import { angleEnd, finder, inlineTargetEnd, isEscapable, labelEnd, titleReader } from './mention-syntax.js';

/** The scheme of a mention's link target: `mention:<user id>`. */
export const MENTION_SCHEME = 'mention:';

const userIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether `value` has the shape of a user id (a UUID). Every id the parser returns passes it, so the server can use
 * the ids as UUIDs without a second check, and a `mention:` link with anything else is only a link.
 */
export function isMentionUserId(value: string): boolean {
  return userIdPattern.test(value);
}

/**
 * The end of a mention, `](mention:<id>)`. A link to a person written any other way (a title, `<…>`, white space, by
 * reference) tells nobody, and the page shows it without the chip. The scheme is lower case only, as the renderer knows
 * it (`MENTION:` shows as plain text, so it must notify nobody); the id may be upper case.
 */
const mentionTarget = /\]\(mention:([0-9a-fA-F-]{36})\)/y;

/** Where the backtick runs of each length start, so the closer of a code span is looked up and not searched for. */
function backtickRuns(text: string): Map<number, { starts: number[]; next: number }> {
  const runs = new Map<number, { starts: number[]; next: number }>();
  for (const run of text.matchAll(/`+/g)) {
    const same = runs.get(run[0].length);
    if (same) same.starts.push(run.index);
    else runs.set(run[0].length, { starts: [run.index], next: 0 });
  }
  return runs;
}

/**
 * Finds the mentions of one paragraph, heading or table cell. Code spans (a run of `n` backticks up to the next run of
 * exactly `n`), autolinks and raw HTML are passed over, whichever starts first; then `]` closes the latest `[`, as
 * CommonMark does it.
 */
function scanInline(
  text: string,
  definitions: ReadonlySet<string>,
  footnotes: ReadonlySet<string>,
  found: Set<string>,
): void {
  const runs = backtickRuns(text);
  const find = finder(text);
  const literalEnd = literalReader(text);
  const titles = titleReader(text);
  /** The `[` and `![` that may still start a link or an image. */
  const open: { at: number; image: boolean }[] = [];
  /** A `[` before this place in `open` is before a link, and links don't hold links. */
  let inactive = 0;
  const mentions: { at: number; id: string }[] = [];

  /** Whether the `[` at `from` and the `]` at `at` are the call of a footnote that exists: `[^name]`. */
  const isFootnote = (from: number, at: number) =>
    footnotes.size > 0 &&
    text[from + 1] === '^' &&
    labelEnd(text, from) === at + 1 &&
    footnotes.has(labelKey(text.slice(from + 2, at)));

  /** The end of the reference after the `]` at `at`, when the name it uses is defined, else -1. */
  const referenceEnd = (from: number, at: number): number => {
    if (definitions.size === 0) return -1;
    const after = labelEnd(text, at + 1);
    if (after > at + 3) return definitions.has(labelKey(text.slice(at + 2, after - 1))) ? after : -1;
    if (labelEnd(text, from) !== at + 1 || !definitions.has(labelKey(text.slice(from + 1, at)))) return -1;
    return after === -1 ? at + 1 : after;
  };

  /** The `]` at `at`. Gives where to read on. */
  const close = (at: number): number => {
    const opener = open.pop();
    if (!opener) return at + 1;
    const active = opener.image || open.length >= inactive;
    inactive = Math.min(inactive, open.length);
    if (!active) return at + 1;
    if (!opener.image && isFootnote(opener.at, at)) return at + 1;
    let end = inlineTargetEnd(text, at + 1, titles);
    if (end !== -1) {
      mentionTarget.lastIndex = at;
      const id = mentionTarget.exec(text)?.[1];
      if (!opener.image && id && isMentionUserId(id)) mentions.push({ at: opener.at, id: id.toLowerCase() });
    } else {
      end = referenceEnd(opener.at, at);
      if (end === -1) return at + 1;
    }
    if (opener.image) {
      // An image shows its description as plain text.
      while ((mentions.at(-1)?.at ?? -1) > opener.at) mentions.pop();
    } else {
      inactive = open.length;
    }
    return end;
  };

  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '\\') {
      i += isEscapable(text[i + 1]) ? 2 : 1;
    } else if (char === '`') {
      let end = i;
      while (text[end] === '`') end++;
      const length = end - i;
      // The scan only moves forward, so each list is read once.
      const same = runs.get(length);
      while (same && (same.starts[same.next] ?? Number.POSITIVE_INFINITY) < end) same.next++;
      const closer = same?.starts[same.next];
      i = closer === undefined ? end : closer + length;
    } else if (char === '<') {
      const end = angleEnd(text, i, find);
      i = end === -1 ? i + 1 : end;
    } else if (char === '[' || (char === '!' && text[i + 1] === '[')) {
      const image = char === '!';
      if (image) i++;
      open.push({ at: i, image });
      i++;
    } else if (char === ']') {
      i = close(i);
    } else {
      // An address written as it is takes what follows it, but not inside brackets.
      const end = open.length === 0 ? literalEnd(i) : -1;
      i = end === -1 ? i + 1 : end;
    }
  }
  for (const { id } of mentions) found.add(id);
}

/**
 * The ids of the people mentioned in `markdown`, once each, lower case, in the order they first appear. A mention is a
 * link `[…](mention:<id>)` the page shows: not one in code, in raw HTML, in an image, in a footnote, in a table cell
 * past the header's or behind a backslash, and not a `mention:` link whose id is not a UUID. A person who has left is
 * still returned: whether they can be told is for the server to decide.
 */
export function parseMentions(markdown: string): string[] {
  const found = new Set<string>();
  // Most texts mention nobody.
  if (!markdown.includes(`](${MENTION_SCHEME}`)) return [];
  const { inline, definitions, footnotes } = readBlocks(markdown);
  for (const text of inline) scanInline(text, definitions, footnotes, found);
  return [...found];
}

/** The ids mentioned in `after` that `before` did not mention: who is newly mentioned by an edit. Create passes `''`. */
export function newMentions(before: string, after: string): string[] {
  const added = parseMentions(after);
  if (added.length === 0) return added;
  const already = new Set(parseMentions(before));
  return added.filter((id) => !already.has(id));
}

/**
 * The Markdown of a mention (P9): `[@Name](mention:<user id>)`, with the brackets and backslashes of the name escaped,
 * and `<` and `|`, which could start raw HTML around the link or end a table cell inside it. A backtick of the name is written as its character reference: it binds tighter than a link, so it could pair with a
 * backtick elsewhere in the text and turn the mention into code, and a backslash does not stop it closing a code span.
 */
export function formatMention(name: string, userId: string): string {
  const label = name
    .replace(/\s+/g, ' ')
    .replace(/[\\[\]<|]/g, '\\$&')
    .replaceAll('`', '&#96;');
  return `[@${label}](${MENTION_SCHEME}${userId})`;
}
