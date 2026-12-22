// Mentions (docs/roadmap-post-mvp.md, decisions P8 and P9): a mention is stored in Markdown as
// `[@Name](mention:<user id>)` and shown with the person's current name, so the name in the text is only what the
// writer saw. This file finds mentions in stored Markdown, for the API (who to tell) and for the web (what to show).
//
// It is a small scanner, not a Markdown parser, so `packages/shared` keeps zod as its only dependency. It follows
// CommonMark where it matters here: a mention inside a code span, a fenced code block or an indented code block is
// text, not a mention (the renderer shows it as code), an image is not a mention, and a backslash escapes `[`.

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
 * `[label](mention:<id>)`. The label holds no unescaped bracket (CommonMark's rule for link text too), which also keeps
 * the scan linear: a text of nothing but `[` fails at the second one. The scheme is lower case only, as the renderer
 * knows it (`MENTION:` shows as plain text, so it must notify nobody); the id may be upper case.
 */
const mentionLink = /\[((?:\\.|[^[\]\\\n])*)\]\(mention:([0-9a-fA-F-]{36})\)/y;

// The lookaheads keep the run whole: no shorter run is tried, so a line is read once, whatever follows the run.
const fenceOpen = /^ {0,3}(`{3,}(?!`)|~{3,}(?!~))(.*)$/;
const listMarker = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;

/** A line indented by four or more columns (a tab counts as four). */
function isIndentedCode(line: string): boolean {
  return /^(?: {4}|\t)/.test(line);
}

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
 * Finds the mentions of one paragraph, skipping code spans. A code span is a run of `n` backticks up to the next run
 * of exactly `n`; a run with no match is plain text.
 */
function scanInline(text: string, found: Set<string>): void {
  const runs = backtickRuns(text);
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '\\') {
      i += 2;
    } else if (char === '`') {
      let end = i;
      while (text[end] === '`') end++;
      const length = end - i;
      // The scan only moves forward, so each list is read once.
      const same = runs.get(length);
      while (same && (same.starts[same.next] ?? Number.POSITIVE_INFINITY) < end) same.next++;
      const close = same?.starts[same.next];
      i = close === undefined ? end : close + length;
    } else if (char === '[' && text[i - 1] !== '!') {
      mentionLink.lastIndex = i;
      const match = mentionLink.exec(text);
      const id = match?.[2];
      if (match && id && isMentionUserId(id)) {
        found.add(id.toLowerCase());
        i = mentionLink.lastIndex;
      } else {
        i++;
      }
    } else {
      i++;
    }
  }
}

/**
 * The ids of the people mentioned in `markdown`, once each, lower case, in the order they first appear. Code spans,
 * fenced and indented code blocks, images and escaped brackets are not mentions, and neither is a `mention:` link whose
 * id is not a UUID. A person who has left is still returned: whether they can be told is for the server to decide.
 */
export function parseMentions(markdown: string): string[] {
  const found = new Set<string>();
  let fence: { char: string; length: number } | null = null;
  let paragraph: string[] = [];
  // Whether the block above is a list item, whose indented lines continue it instead of being code.
  let inList = false;
  // The previous line was blank, or the previous block ended: an indented line now may start a code block.
  let blockStart = true;
  let inIndentedCode = false;
  const flush = () => {
    if (paragraph.length > 0) scanInline(paragraph.join('\n'), found);
    paragraph = [];
  };

  for (const line of markdown.split(/\r\n|\r|\n/)) {
    if (fence) {
      const closing = new RegExp(`^ {0,3}${fence.char}{${fence.length},}[ \\t]*$`);
      if (closing.test(line)) fence = null;
      continue;
    }
    const opening = fenceOpen.exec(line);
    // An info string after a backtick fence can't hold a backtick: then it is a code span, not a fence.
    if (opening?.[1] && !(opening[1].startsWith('`') && opening[2]?.includes('`'))) {
      flush();
      fence = { char: opening[1].charAt(0), length: opening[1].length };
      blockStart = true;
      inIndentedCode = false;
      continue;
    }
    if (line.trim() === '') {
      flush();
      blockStart = true;
      // A blank line keeps an indented code block open: the next indented line continues it.
      continue;
    }
    if (isIndentedCode(line) && (blockStart || inIndentedCode) && !inList) {
      flush();
      inIndentedCode = true;
      blockStart = false;
      continue;
    }
    inIndentedCode = false;
    if (!isIndentedCode(line)) inList = listMarker.test(line) || (inList && !blockStart);
    blockStart = false;
    paragraph.push(line);
  }
  flush();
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
 * The Markdown of a mention (P9): `[@Name](mention:<user id>)`, with the brackets and backslashes of the name escaped.
 * A backtick of the name is written as its character reference: it binds tighter than a link, so it could pair with a
 * backtick elsewhere in the text and turn the mention into code, and a backslash does not stop it closing a code span.
 */
export function formatMention(name: string, userId: string): string {
  const label = name
    .replace(/\s+/g, ' ')
    .replace(/[\\[\]]/g, '\\$&')
    .replaceAll('`', '&#96;');
  return `[@${label}](${MENTION_SCHEME}${userId})`;
}
