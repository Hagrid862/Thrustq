// Atlassian Document Format (ADF), the JSON tree Jira Cloud returns for descriptions and comments, to the Markdown the
// Thrustq renderer shows (apps/web/components/markdown.tsx: CommonMark and GFM, no raw HTML, links only to http, https and
// mailto). A pure function: no input and no clock but the document, the same document gives the same text, and it never
// throws. What it cannot keep is named in `losses`. What is supported: docs/guides/import-github.md#adf-to-markdown.
//
// Rules the output keeps:
// - Text is escaped, so a word of the document can never become Markdown syntax, a raw HTML tag or a character entity.
// - An address written as plain text (http, https, www, an e-mail with an underscore) is written as an explicit link, not
//   escaped: the renderer would link it itself, with the backslashes of the escaping inside the target.
// - A link is kept only when its address is http, https or mailto; any other scheme drops the link and keeps its text.
// - A mention is the plain text `@Name` (not a `mention:` link: the author of a Jira mention is not a Thrustq user).
// - An image is never an image: a file of Jira becomes the note "Attachment not imported", an external one a link.
// - A node this file does not know becomes its text, never an error.

export interface AdfResult {
  /** The Markdown, without a trailing newline; empty when the document has no text. */
  readonly markdown: string;
  /** What the Markdown no longer says, one line each, without repeats, in the order it was met. Empty when nothing was lost. */
  readonly losses: readonly string[];
}

type Json = unknown;
interface AdfNode {
  readonly type: string;
  readonly text?: string;
  readonly content?: readonly Json[];
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly marks?: readonly Json[];
}

/** How deep the tree may nest before the rest is written flat; a real document nests a dozen levels at most. */
const MAX_DEPTH = 40;
/**
 * A table is padded to its widest row, so its cells are rows times columns, which a small document can make millions of.
 * It stays a table up to this many cells, or this many for each row and cell it has.
 */
const FREE_GRID = 1_000;
const GRID_PER_NODE = 4;
const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/** Nodes that sit inside a paragraph (a line of text). Everything else starts a block. */
const INLINE = new Set([
  'text',
  'hardBreak',
  'mention',
  'emoji',
  'date',
  'status',
  'inlineCard',
  'mediaInline',
  'inlineExtension',
  'placeholder',
]);

/** Converts an ADF document (the object, or the JSON text of it) to Markdown. Anything else gives empty text and a loss. */
export function adfToMarkdown(input: unknown): AdfResult {
  const losses = new Set<string>();
  const lose = (what: string) => losses.add(what);
  const root = parseDocument(input, lose);
  const markdown = root === null ? '' : joinBlocks(blocksOf(root.content, 0, { lose, flat: false }));
  return { markdown, losses: [...losses] };
}

interface Context {
  readonly lose: (what: string) => void;
  /** On one line only (a table cell, a heading): a line break is a space. */
  readonly flat: boolean;
  /** Below a table cell, where a second table cannot be one. */
  readonly inCell?: boolean;
}

function parseDocument(input: unknown, lose: (what: string) => void): AdfNode | null {
  let value = input;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      lose('not an ADF document');
      return null;
    }
  }
  if (value === null || value === undefined) return null;
  const node = asNode(value);
  if (node === null || node.type !== 'doc') {
    lose('not an ADF document');
    return null;
  }
  return node;
}

function asNode(value: unknown): AdfNode | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.type !== 'string') return null;
  return record as unknown as AdfNode;
}

const childrenOf = (node: AdfNode): readonly AdfNode[] =>
  (Array.isArray(node.content) ? node.content : []).flatMap((child) => {
    const found = asNode(child);
    return found === null ? [] : [found];
  });

const attr = (node: AdfNode, name: string): unknown =>
  typeof node.attrs === 'object' && node.attrs !== null ? node.attrs[name] : undefined;
const stringAttr = (node: AdfNode, name: string): string => {
  const value = attr(node, name);
  return typeof value === 'string' ? value : '';
};

// ---------------------------------------------------------------------------------------------------------------------
// Text

/** Control characters other than the tab and the line feed (a carriage return too) are dropped: a stray byte must not reach a description. */
const CONTROL = /[^\P{Cc}\t\n]/gu;

/**
 * Escapes what Markdown would read as syntax. A backslash before an ASCII punctuation mark is always a literal mark
 * (CommonMark), so this holds in every context. `|` is left to the table cell, line starts to `escapeLineStarts`.
 */
function escapeText(value: string): string {
  return value.replace(CONTROL, '').replace(/[\\`*_[\]<>~&]/g, '\\$&');
}

/** A line that starts with `#`, `>`, `-`, `+`, `=` or `1.` would start a heading, quote, list or rule: put a backslash in front. */
function escapeLineStarts(value: string): string {
  return value
    .split('\n')
    .map((line) => line.replace(/^([#>+\-=])/, '\\$1').replace(/^(\d{1,9})([.)])/, '$1\\$2'))
    .join('\n');
}

/**
 * What the renderer links by itself in plain text (GFM autolink literals): `http://` and `https://` addresses, `www.`
 * addresses, and e-mail addresses. It ends an address at a space or `<`, then gives back the closing punctuation. The
 * escaping of `escapeText` would end up inside the link target (`a\_b` is the target `a%5C_b`), so these are found
 * first and written as links with an explicit target. Like the renderer, `http` after an ASCII letter is not an address,
 * and `www.` is one only at the start or after a space or punctuation. An e-mail address starts where its run of address
 * characters starts (the look-behind), so a long word with no `@` is read once, not from every position.
 */
const ADDRESS =
  /(?<![A-Za-z])https?:\/\/[^\s<]+|(?<![^\s\p{P}\p{S}])www\.(?=[^\s<])[^\s<]+|(?<![A-Za-z0-9._+-])[A-Za-z0-9._+-]+@[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+/giu;
/** What the renderer does not count into an address when it comes last, and `]`, which would only be misread. */
const TRAILING = '?!.,:;*_~\'"]>';

/** The address without the closing punctuation, and without a `)` that has no `(` before it. */
function trimAddress(value: string): string {
  let end = value.length;
  let open = 0;
  let close = 0;
  for (const char of value) {
    if (char === '(') open += 1;
    else if (char === ')') close += 1;
  }
  while (end > 0) {
    const char = value[end - 1] ?? '';
    if (TRAILING.includes(char)) end -= 1;
    else if (char === ')' && close > open) {
      close -= 1;
      end -= 1;
    } else break;
  }
  return value.slice(0, end);
}

/** `[address](target)` for the part of a match that is an address, with the length of that part; null when it is none. */
function addressLink(found: string): { readonly markdown: string; readonly length: number } | null {
  if (/^(?:https?:\/\/|www\.)/i.test(found)) {
    const address = trimAddress(found);
    const target = address.replace(/\\/g, '%5C');
    const href = safeHref(/^www\./i.test(address) ? `https://${target}` : target, true);
    return href === null ? null : { markdown: `[${escapeText(address)}](${href})`, length: address.length };
  }
  // Only an e-mail address with an underscore needs this: without one, the escaping leaves it as it is.
  // The look-behind: without it a long run of `_` before the address is read again from each of them.
  const email = found.replace(/(?<![-_])[-_]+$/, '');
  if (!email.includes('_')) return null;
  const href = safeHref(`mailto:${email}`, true);
  return href === null ? null : { markdown: `[${escapeText(email)}](${href})`, length: email.length };
}

/** An e-mail address with an underscore, the one kind of address that is looked for inside a run that is no address. */
const EMAIL = /(?<![A-Za-z0-9._+-])[A-Za-z0-9._+-]+@[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+/g;

/** Text the renderer must not link: a backslash before the `.` of each `www.` and the `:` of each `http:`. */
const unlinked = (value: string): string => escapeText(value).replace(/www(?=\.)|https?(?=:)/gi, '$&\\');

/**
 * A run that looks like an address and that `safeHref` does not take (`www.x.test[`). The renderer would still link it,
 * or an address further in it, with the backslashes of the escaping in the text, so no `www.` or `http:` in it is left
 * to link. It is read once: looking for an address again from each of them is quadratic.
 */
function escapeBrokenAddress(run: string): string {
  let out = '';
  let from = 0;
  for (const match of run.matchAll(EMAIL)) {
    const link = addressLink(match[0]);
    if (link === null) continue;
    out += unlinked(run.slice(from, match.index)) + link.markdown;
    from = match.index + link.length;
  }
  return out + unlinked(run.slice(from));
}

/** Text that is not code and not inside a link: escaped, except for the addresses in it, which are links. */
function escapeProse(value: string): string {
  const clean = value.replace(CONTROL, '');
  let out = '';
  let from = 0;
  for (const match of clean.matchAll(ADDRESS)) {
    const link = addressLink(match[0]);
    // An e-mail address that is left as it is has nothing to break.
    if (link === null && !/^(?:www\.|https?:)/i.test(match[0])) continue;
    out += escapeText(clean.slice(from, match.index)) + (link?.markdown ?? escapeBrokenAddress(match[0]));
    from = match.index + (link?.length ?? match[0].length);
  }
  return guardImage(out + escapeText(clean.slice(from)));
}

/** `!` right before a `[` starts an image, so `Done!https://…` would lose its `!`: it gets a backslash. */
function guardImage(markdown: string): string {
  return markdown.replace(/!(?=\[)/g, '\\!');
}

const BREAK = '\\\n';

/** A code span: the fence is longer than any run of backticks inside, and padded when the text starts or ends with one. */
function codeSpan(value: string): string {
  const text = value.replace(CONTROL, '').replace(/\n/g, ' ');
  if (text.trim() === '') return text;
  // Not `Math.max(...)`, here and for the width of a table: one argument for each run of the input overflows the stack.
  const longest = (text.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0);
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') || (text.startsWith(' ') && text.endsWith(' ')) ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/**
 * A link target that is safe to print inside `(...)`, or null when the scheme is not http, https or mailto. A character
 * that would end or open something is percent-encoded (a backtick
 * too: a code span binds tighter than a link, so one in the target would pair with the next code span). With `literalParens` a parenthesis gets a backslash instead, which
 * the renderer reads back as the parenthesis: the target of an address written in the text is the address itself. An `&`
 * that would be read as an entity (`&amp;`) gets a backslash too.
 */
function safeHref(value: unknown, literalParens = false): string | null {
  if (typeof value !== 'string') return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (!SAFE_PROTOCOLS.has(url.protocol)) return null;
  return url.href
    .replace(/[()\\<>`\s]/g, (char) =>
      literalParens && (char === '(' || char === ')')
        ? `\\${char}`
        : `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
    )
    .replace(/&(?=#?[A-Za-z0-9]+;)/g, '\\&');
}

// ---------------------------------------------------------------------------------------------------------------------
// Inline

interface Piece {
  /** The Markdown of the piece, marks included. */
  readonly text: string;
  /** The marks this piece was made with, to merge neighbours that share them. */
  readonly key: string;
  /** The text with no marks yet, only for a `text` node. */
  readonly raw: string | null;
  readonly marks: readonly Mark[];
  /** The note of an attachment, `_..._`. */
  readonly note?: boolean;
}

interface Mark {
  readonly type: string;
  readonly href?: string | null;
}

const markKey = (marks: readonly Mark[]): string => marks.map((mark) => `${mark.type}:${mark.href ?? ''}`).join('|');

function marksOf(node: AdfNode, ctx: Context): readonly Mark[] {
  const found: Mark[] = [];
  for (const raw of Array.isArray(node.marks) ? node.marks : []) {
    const mark = asNode(raw);
    if (mark === null) continue;
    switch (mark.type) {
      case 'code':
      case 'em':
      case 'strong':
      case 'strike':
        found.push({ type: mark.type });
        break;
      case 'link': {
        const href = safeHref(attr(mark, 'href'));
        if (href === null) ctx.lose('link dropped (not an http, https or mailto address)');
        else found.push({ type: 'link', href });
        break;
      }
      default:
        ctx.lose(`mark "${mark.type}" dropped`);
    }
  }
  // One order whatever the document says: code inside, then emphasis, then the link around it all.
  const order = ['code', 'em', 'strong', 'strike', 'link'];
  // The first mark of each type. Not a search for each mark: that is quadratic on a long list of them.
  return order.flatMap((type) => found.find((mark) => mark.type === type) ?? []);
}

/** Emphasis markers must hug the text, so the spaces around the text stay outside them. */
function wrap(open: string, text: string, close = open): string {
  // Not `/\s*$/`: it is quadratic on a long run of spaces inside the text.
  const lead = text.slice(0, text.length - text.trimStart().length);
  const trail = text.trim() === '' ? '' : text.slice(text.trimEnd().length);
  const body = text.trim();
  return body === '' ? text : `${lead}${open}${body}${close}${trail}`;
}

const EMPHASIS_DROPPED = 'emphasis dropped next to a letter and a punctuation mark';

/** As the parser sees it: it reads one UTF-16 code unit, so an emoji or another astral symbol counts as a letter. */
const isPunctuation = (char: string): boolean => char.length === 1 && /[\p{P}\p{S}]/u.test(char);
const isSpace = (char: string): boolean => char === '' || /\s/u.test(char);

/**
 * CommonMark opens `**` only before a word character or after a space or punctuation, and closes it only after a word
 * character or before a space or punctuation (the flanking rules). `x**(a)**y` and `**Note.**next` are plain text for the
 * renderer. `before` and `after` are the characters next to the piece; when a mark would not work, it is dropped and
 * `lose` says so, instead of printing asterisks.
 */
function emphasis(text: string, open: string, before: string, after: string, ctx: Context): string {
  // `_` is stricter than `*`: it never opens or closes inside a word.
  const strict = open === '_';
  const body = text.trim();
  if (body === '') return text;
  const first = [...body][0] ?? '';
  const last = [...body].at(-1) ?? '';
  const lead = /^\s/.test(text) ? ' ' : before;
  const trail = /\s$/.test(text) ? ' ' : after;
  // Next to the `~` of a strikethrough, or an escaped one, the parser lets `*` and `**` open and close whatever is beside.
  const star = open === '*' || open === '**';
  const opens = (!isPunctuation(first) && !strict) || (star && first === '~') || isSpace(lead) || isPunctuation(lead);
  const closes = (!isPunctuation(last) && !strict) || (star && last === '~') || isSpace(trail) || isPunctuation(trail);
  if (!opens || !closes) {
    ctx.lose(EMPHASIS_DROPPED);
    return text;
  }
  return wrap(open, text);
}

function applyMarks(raw: string, marks: readonly Mark[], ctx: Context, before: string, after: string): string {
  const hasCode = marks.some((mark) => mark.type === 'code');
  const linked = marks.some((mark) => mark.type === 'link');
  // The renderer links nothing inside a link, so an address in a linked text is escaped like any other text.
  let text = hasCode ? codeSpan(raw) : linked ? escapeText(raw) : escapeProse(raw);
  if (ctx.flat) text = text.replace(/\n/g, ' ');
  // Inside a link the text is between `[` and `]`.
  const [near, far] = linked ? ['[', ']'] : [before, after];
  for (const mark of marks) {
    // Next to a `*` (a bold neighbour), `*...*` and `**...**` run together into `***`, which is read the wrong way round.
    if (mark.type === 'em') text = emphasis(text, near === '*' || far === '*' ? '_' : '*', near, far, ctx);
    else if (mark.type === 'strong') text = emphasis(text, '**', near, far, ctx);
    else if (mark.type === 'strike') text = emphasis(text, '~~', near, far, ctx);
    else if (mark.type === 'link') text = wrap('[', text, `](${mark.href})`);
  }
  return text;
}

function emojiText(node: AdfNode): string {
  return stringAttr(node, 'text') || stringAttr(node, 'shortName');
}

/** The day of a Jira date node: a millisecond timestamp in a string, as `YYYY-MM-DD` in UTC. */
function dateText(node: AdfNode): string {
  const raw = attr(node, 'timestamp');
  const millis = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : Number.NaN;
  const date = new Date(millis);
  return Number.isFinite(millis) && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : '';
}

/** The words of a node and everything below it, for the nodes this file does not know. A loop: no depth is too deep. */
function plainText(node: AdfNode): string {
  const parts: string[] = [];
  // What is still to be written, the last first: a node, or what goes between two of them.
  const open: (AdfNode | string)[] = [node];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    if (typeof next === 'string') {
      parts.push(next);
      continue;
    }
    if (typeof next.text === 'string') {
      parts.push(next.text);
      continue;
    }
    const current = next;
    const children = childrenOf(current);
    if (children.length === 0) {
      const own = ['text', 'title', 'url', 'shortName', 'alt'].map((name) => stringAttr(current, name));
      parts.push(own.find((value) => value !== '') ?? '');
      continue;
    }
    const between = children.some((child) => !INLINE.has(child.type)) ? '\n' : '';
    for (let index = children.length - 1; index >= 0; index -= 1) {
      open.push(children[index] as AdfNode);
      if (index > 0) open.push(between);
    }
  }
  return parts.join('');
}

/**
 * The text of a code block. It holds only text, so whatever else a broken one has keeps its lines: a node that is on a
 * line of its own (`OWN_LINE`), at any depth, and a hard break. A loop: no depth is too deep.
 */
function codeText(block: AdfNode): string {
  const parts: string[] = [];
  let ended = true;
  let apart = false;
  // What is still to be written, the last first; null is the end of a node on a line of its own.
  const open: (AdfNode | null)[] = [...childrenOf(block)].reverse();
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    if (next === null || OWN_LINE.has(next.type)) apart = true;
    if (next === null) continue;
    if (OWN_LINE.has(next.type)) open.push(null);
    const children = typeof next.text === 'string' ? [] : childrenOf(next);
    if (children.length > 0) {
      for (let index = children.length - 1; index >= 0; index -= 1) open.push(children[index] as AdfNode);
      continue;
    }
    const own = next.type === 'hardBreak' ? '\n' : plainText(next);
    if (own === '') continue;
    if (apart && !ended) parts.push('\n');
    apart = false;
    ended = own.endsWith('\n');
    parts.push(own);
  }
  return parts.join('');
}

function mediaNote(node: AdfNode, ctx: Context): string {
  if (attr(node, 'type') === 'external') {
    const href = safeHref(attr(node, 'url'));
    if (href !== null) {
      const label = stringAttr(node, 'alt') || stringAttr(node, 'url');
      return `[${escapeText(label)}](${href})`;
    }
  }
  ctx.lose('attachment not imported');
  const name = stringAttr(node, 'alt');
  return name === '' ? '_Attachment not imported_' : `_Attachment not imported: ${escapeText(name)}_`;
}

const breakPiece = (ctx: Context): Piece => ({ text: ctx.flat ? ' ' : BREAK, key: '', raw: null, marks: [] });

/**
 * The nodes that start a line of their own. A broken document can hold them inside a line, and their words must not run
 * into the words next to them.
 */
const OWN_LINE = new Set([
  'paragraph',
  'heading',
  'codeBlock',
  'blockquote',
  'panel',
  'rule',
  'bulletList',
  'orderedList',
  'listItem',
  'taskList',
  'taskItem',
  'decisionList',
  'decisionItem',
  'table',
  'tableRow',
  'tableHeader',
  'tableCell',
  'expand',
  'nestedExpand',
  'layoutSection',
  'layoutColumn',
]);

/** The start or the end of such a node among the pieces: `lineBreaks` makes a break of it where there is text to part. */
const BOUNDARY: Piece = { text: '', key: '', raw: null, marks: [] };

/** One break wherever a boundary has text on both sides, however many boundaries meet there. */
function lineBreaks(pieces: readonly Piece[], ctx: Context): Piece[] {
  const out: Piece[] = [];
  let due = false;
  for (const piece of pieces) {
    if (piece === BOUNDARY) {
      due = out.length > 0;
      continue;
    }
    if (due) out.push(breakPiece(ctx));
    due = false;
    out.push(piece);
  }
  return out;
}

/** The pieces of one inline node (a text node with its marks is one piece; a node with children can be several). */
function inlinePieces(node: AdfNode, ctx: Context): Piece[] {
  const plain = (text: string): Piece[] => [{ text, key: '', raw: null, marks: [] }];
  switch (node.type) {
    case 'text': {
      const marks = marksOf(node, ctx);
      const raw = typeof node.text === 'string' ? node.text : '';
      return raw === '' ? [] : [{ text: '', key: markKey(marks), raw, marks }];
    }
    case 'hardBreak':
      return [breakPiece(ctx)];
    case 'mention': {
      const name = stringAttr(node, 'text').replace(/^@/, '').trim();
      return plain(`@${name === '' ? 'unknown' : escapeText(name)}`);
    }
    case 'emoji':
      return plain(escapeText(emojiText(node)));
    case 'date':
      return plain(escapeText(dateText(node)));
    case 'status':
      return plain(escapeText(stringAttr(node, 'text')));
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard': {
      const href = safeHref(attr(node, 'url'));
      if (href !== null) return plain(`[${escapeText(stringAttr(node, 'url'))}](${href})`);
      ctx.lose(`${node.type} without an address dropped`);
      return [];
    }
    case 'mediaInline':
    case 'media': {
      const text = mediaNote(node, ctx);
      return [{ text, key: '', raw: null, marks: [], note: text.startsWith('_') }];
    }
    case 'placeholder':
      return plain(escapeText(stringAttr(node, 'text')));
    case 'inlineExtension': {
      ctx.lose(`macro "${stringAttr(node, 'extensionKey') || 'unknown'}" read as text`);
      return plain(escapeText(stringAttr(node, 'text')));
    }
    default:
      return unknownPieces(node, ctx);
  }
}

/** The nodes `inlinePieces` reads by itself; it asks `unknownPieces` about every other one. */
const isKnownInline = (node: AdfNode): boolean =>
  INLINE.has(node.type) || node.type === 'blockCard' || node.type === 'embedCard' || node.type === 'media';

/**
 * A node this file does not know, in a line of text: what is inside it, and a note that it was not understood. The nodes
 * below it keep their marks, links and line breaks. A loop, not a recursion: no depth is too deep for it.
 */
function unknownPieces(root: AdfNode, ctx: Context): Piece[] {
  const pieces: Piece[] = [];
  // What is still to be read, the last first: a node, or the end of one that has a line of its own.
  const open: (AdfNode | null)[] = [root];
  for (let node = open.pop(); node !== undefined; node = open.pop()) {
    if (node === null) {
      pieces.push(BOUNDARY);
      continue;
    }
    if (isKnownInline(node)) {
      for (const piece of inlinePieces(node, ctx)) pieces.push(piece);
      continue;
    }
    ctx.lose(`node "${node.type}" read as text`);
    if (OWN_LINE.has(node.type)) {
      pieces.push(BOUNDARY);
      open.push(null);
    }
    const inner = childrenOf(node);
    if (inner.length === 0) {
      const text = escapeText(typeof node.text === 'string' ? node.text : plainText(node));
      if (text !== '') pieces.push({ text, key: '', raw: null, marks: [] });
    }
    for (let index = inner.length - 1; index >= 0; index -= 1) open.push(inner[index] as AdfNode);
  }
  return pieces;
}

/** The first character a piece prints, for the piece before it: a marked piece starts with its mark, which is punctuation. */
function firstChar(piece: Piece): string {
  if (piece.raw === null) return [...piece.text][0] ?? '';
  const start = [...piece.raw][0] ?? '';
  if (/\s/u.test(start)) return ' ';
  const mark = piece.marks.at(-1);
  return mark === undefined
    ? ([...escapeProse(piece.raw)][0] ?? '')
    : mark.type === 'em' || mark.type === 'strong'
      ? '*'
      : mark.type === 'strike'
        ? '~'
        : mark.type === 'link'
          ? '['
          : '`';
}

/** The emphasis mark a piece prints outermost (a link goes around everything, so it has none then), else null. */
function outerSpan(piece: Piece): 'strong' | 'strike' | 'em' | null {
  if (piece.raw === null || piece.marks.some((mark) => mark.type === 'link')) return null;
  for (const type of ['strike', 'strong', 'em'] as const) {
    if (piece.marks.some((mark) => mark.type === type)) return type;
  }
  return null;
}

const without = (piece: Piece, type: string): Piece => {
  const marks = piece.marks.filter((mark) => mark.type !== type);
  return { ...piece, marks, key: markKey(marks) };
};

/**
 * The Markdown of a run of pieces. Neighbours that are all bold (or italic, or struck through) but differ in other marks
 * (bold, then bold and italic) would print `**a****_b_**`, which the renderer shows with the asterisks: they are nested
 * into one `**` (`*`, `~~`) span instead.
 * `outerBefore` and `outerAfter` are the characters around the run.
 */
function renderPieces(input: readonly Piece[], ctx: Context, outerBefore: string, outerAfter: string): string {
  // Its own copy: the members of a dropped span are written back in place, so a long run is not copied for each one.
  const pieces = [...input];
  // Joined at the end: changing the end of one growing string copies all of it each time.
  const parts: string[] = [];
  let last = outerBefore;
  const add = (part: string) => {
    if (part === '') return;
    // Only an unescaped `!` can end the text here: nothing this file writes ends in one.
    const before = parts.at(-1);
    if (part.startsWith('[') && last === '!' && before !== undefined)
      parts[parts.length - 1] = `${before.slice(0, -1)}\\!`;
    parts.push(part);
    last = [...part].at(-1) ?? last;
  };
  let index = 0;
  while (index < pieces.length) {
    const piece = pieces[index];
    if (piece === undefined) break;
    if (piece.raw === null) {
      add(piece.text);
      index += 1;
      continue;
    }
    const span = outerSpan(piece);
    let end = index + 1;
    if (span !== null) {
      while (end < pieces.length && outerSpan(pieces[end] as Piece) === span) end += 1;
    }
    const next = pieces[end];
    const after = next === undefined ? outerAfter : firstChar(next);
    if (span !== null && end - index > 1) {
      const members = pieces.slice(index, end).map((member) => without(member, span));
      // The inner run is judged next to the span's own marks, so its losses are kept until the span is known to stay.
      const inside: string[] = [];
      const scratch: Context = { ...ctx, lose: (what) => inside.push(what) };
      const inner = renderPieces(members, scratch, '', '');
      // Next to a `*`, `*...*` and `**...**` run together into `***`, which is read the wrong way round.
      const open = span === 'strong' ? '**' : span === 'strike' ? '~~' : last === '*' || after === '*' ? '_' : '*';
      const wrapped = emphasis(inner, open, last, after, scratch);
      if (wrapped === inner && inner.trim() !== '') {
        // The span does not work here (a letter right after it). The members go back into the run without it, so what is
        // left of their marks is judged next to what is really there, and next to the pieces that follow. Each member has
        // one mark less, so this ends.
        ctx.lose(EMPHASIS_DROPPED);
        for (const [offset, member] of members.entries()) pieces[index + offset] = member;
        continue;
      } else {
        for (const what of inside) ctx.lose(what);
        add(wrapped);
      }
    } else {
      add(applyMarks(piece.raw, piece.marks, ctx, last, after));
    }
    index = end;
  }
  return parts.join('');
}

/** What the parser takes a character to be next to a `*`, `_` or `~`: the start and the end of a line count as a space. */
function kindOf(char: string): 'space' | 'punctuation' | 'other' {
  if (isSpace(char)) return 'space';
  return isPunctuation(char) ? 'punctuation' : 'other';
}

interface Delimiter {
  readonly char: string;
  length: number;
  readonly opens: boolean;
  readonly closes: boolean;
}

/** Whether a run of `char` between `previous` and `next` can open and close, as micromark (the renderer's parser) has it. */
function delimiter(char: string, length: number, previous: string, next: string): Delimiter {
  const before = kindOf(previous);
  const after = kindOf(next);
  // Next to the `~` of a strikethrough, `*` and `_` may open and close whatever is on the other side.
  const emphasisChar = char !== '~';
  const left = after === 'other' || (after === 'punctuation' && before !== 'other') || (emphasisChar && next === '~');
  const right =
    before === 'other' || (before === 'punctuation' && after !== 'other') || (emphasisChar && previous === '~');
  const strict = char === '_';
  return {
    char,
    length,
    opens: strict ? left && (before !== 'other' || !right) : left,
    closes: strict ? right && (after !== 'other' || !left) : right,
  };
}

const runEnd = (text: string, from: number): number => {
  let end = from + 1;
  while (text[end] === text[from]) end += 1;
  return end;
};

/** The index after the code span that starts at `from`, or -1 when it has none, or when two code spans run into one. */
function codeSpanEnd(text: string, from: number): number {
  const open = runEnd(text, from);
  const fence = open - from;
  let at = text.indexOf('`', open);
  while (at !== -1) {
    const end = runEnd(text, at);
    if (end - at === fence) return end;
    // `codeSpan` makes a fence longer than every run inside, so a longer one is the end of one span and the next.
    if (end - at > fence) return -1;
    at = text.indexOf('`', end);
  }
  return -1;
}

/**
 * Whether the parser reads every `*`, `_`, `~` and backtick this file wrote as a mark, so that none shows as text. The
 * words are escaped by then, so whatever is not behind a backslash, in a code span or in a link target is a mark. It
 * reads the line once, with a stack of what is open: a mark that does not pair with the one on top is a failure.
 */
function marksPair(markdown: string): boolean {
  const open: (Delimiter | '[')[] = [];
  let at = 0;
  while (at < markdown.length) {
    const char = markdown[at] as string;
    if (char === '\\') {
      at += 2;
    } else if (char === '`') {
      at = codeSpanEnd(markdown, at);
      if (at === -1) return false;
    } else if (char === '[') {
      open.push('[');
      at += 1;
    } else if (char === ']' && markdown[at + 1] === '(') {
      if (open.pop() !== '[') return false;
      for (at += 2; at < markdown.length && markdown[at] !== ')'; at += 1) if (markdown[at] === '\\') at += 1;
      at += 1;
    } else if (char === '*' || char === '_' || char === '~') {
      const start = at;
      const end = runEnd(markdown, start);
      const run = delimiter(char, end - start, markdown[start - 1] ?? '', markdown[end] ?? '');
      at = end;
      if (char === '~' && run.length !== 2) return false;
      while (run.closes && run.length > 0) {
        const top = open.at(-1);
        if (top === undefined || top === '[' || top.char !== char || !top.opens) break;
        // The "rule of three" of CommonMark.
        if ((top.closes || run.opens) && run.length % 3 !== 0 && (top.length + run.length) % 3 === 0) break;
        const used = char === '~' || (top.length > 1 && run.length > 1) ? 2 : 1;
        top.length -= used;
        run.length -= used;
        if (top.length === 0) open.pop();
      }
      if (run.length > 0) {
        // A run that closed something and still opens: this file never means that, so it is read as a failure.
        if (!run.opens || run.length < end - start) return false;
        open.push(run);
      }
    } else {
      at += 1;
    }
  }
  return open.length === 0;
}

/** Neighbouring text with the same marks is one piece, so `**a****b**` never happens. */
function mergePieces(input: Iterable<Piece>): Piece[] {
  const pieces: Piece[] = [];
  for (const piece of input) {
    const last = pieces[pieces.length - 1];
    if (piece.raw !== null && last !== undefined && last.raw !== null && last.key === piece.key) {
      pieces[pieces.length - 1] = { ...last, raw: `${last.raw}${piece.raw}` };
    } else pieces.push(piece);
  }
  return pieces;
}

/** A `_` does not open or close next to a letter or a digit, so a note that would touch one gets a space. */
function spaceNotes(pieces: readonly Piece[]): Piece[] {
  const touches = (neighbour: Piece | undefined, at: 0 | -1): boolean => {
    if (neighbour === undefined) return false;
    // The note next to it starts and ends with `_`, and two of them would run together.
    return neighbour.note === true || kindOf((neighbour.raw ?? neighbour.text).slice(at).charAt(0)) === 'other';
  };
  return pieces.map((piece, index) => {
    if (piece.note !== true) return piece;
    const previous = pieces[index - 1];
    // Of two notes, the second one adds the space between them.
    const lead = touches(previous, -1) ? ' ' : '';
    const next = pieces[index + 1];
    const trail = next?.note !== true && touches(next, 0) ? ' ' : '';
    return { ...piece, text: `${lead}${piece.text}${trail}` };
  });
}

/** One line of text from a run of inline nodes. */
function inlineOf(nodes: readonly AdfNode[], ctx: Context): string {
  const read = nodes.flatMap((node) => inlinePieces(node, ctx));
  const pieces = mergePieces(spaceNotes(lineBreaks(read, ctx)));
  let text = renderPieces(pieces, ctx, '', '');
  if (!marksPair(text)) {
    // A mix of marks `emphasis` does not foresee (the next piece loses its mark, two code spans meet): the line is made
    // again with no bold, italic or strike, so that no mark of ours shows as text.
    ctx.lose(EMPHASIS_DROPPED);
    const plain = pieces.map((piece) => ['em', 'strong', 'strike'].reduce(without, piece));
    text = renderPieces(mergePieces(plain), ctx, '', '');
  }
  // A break at the start or the end of a block says nothing, and a line may not start with spaces (four make code).
  const lines = text
    .split('\n')
    .map((line) => line.replace(/^[ \t]+/, ''))
    .join('\n');
  return (
    lines
      // The look-behind: without it a long run of breaks inside the text is read again from each of them.
      .replace(/(?<!\\\n)(\\\n)+$/, '')
      .replace(/^(\\\n)+/, '')
      .trim()
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Blocks

const joinBlocks = (blocks: readonly string[]): string => blocks.filter((block) => block !== '').join('\n\n');

/** Block nodes of a container; inline nodes met on the way are gathered into paragraphs. */
function blocksOf(nodes: readonly Json[] | undefined, depth: number, ctx: Context): string[] {
  const out: string[] = [];
  let run: AdfNode[] = [];
  const flush = () => {
    if (run.length > 0) out.push(escapeLineStarts(inlineOf(run, ctx)));
    run = [];
  };
  // `content` of a broken document need not be a list, and the converter never throws.
  for (const raw of Array.isArray(nodes) ? nodes : []) {
    const node = asNode(raw);
    if (node === null) continue;
    if (INLINE.has(node.type)) {
      run.push(node);
      continue;
    }
    flush();
    // Not `push(...)`: a node that holds many blocks would give one argument for each.
    for (const block of blockOf(node, depth + 1, ctx)) out.push(block);
  }
  flush();
  return out.filter((block) => block !== '');
}

const indentLines = (text: string, prefix: string, firstPrefix = prefix): string =>
  text
    .split('\n')
    .map((line, index) => (line === '' ? '' : `${index === 0 ? firstPrefix : prefix}${line}`))
    .join('\n');

/** A paragraph's line, as a block of its own. Used for the content of headings, cells and items. */
const paragraphText = (node: AdfNode, ctx: Context): string => escapeLineStarts(inlineOf(childrenOf(node), ctx));

/** The title of an expand, in bold, as a block before its content. */
const titleOf = (node: AdfNode): string[] => {
  const title = node.type === 'expand' || node.type === 'nestedExpand' ? stringAttr(node, 'title') : '';
  return title === '' ? [] : [wrap('**', escapeLineStarts(escapeText(title)))];
};

const taskMarker = (item: AdfNode): string => `- [${stringAttr(item, 'state') === 'DONE' ? 'x' : ' '}] `;

/** A list item behind its marker, the lines after the first one under the text. */
const markedItem = (marker: string, body: string): string => {
  if (body === '') return marker.trimEnd();
  // `- ---` is a rule by itself, not an item that holds one. Only a rule starts a body with `---`: text is escaped.
  const text = marker === '- ' ? body.replace(/^---(?=\n|$)/, '***') : body;
  return indentLines(text, ' '.repeat(marker.length), marker);
};

/** The nodes `blockOf` writes without going further down the tree. */
const FLAT_BLOCKS = new Set([
  'paragraph',
  'heading',
  'codeBlock',
  'rule',
  'media',
  'blockCard',
  'embedCard',
  'extension',
]);

/**
 * A node that nests past `MAX_DEPTH`: everything below it in document order, with nothing around it. The words, marks,
 * links, dates, line breaks and checkboxes stay, the levels do not. A loop, not a recursion: no depth is too deep for it.
 */
function flatBlocks(root: AdfNode, ctx: Context): string[] {
  type Work = { readonly node: AdfNode } | { readonly run: readonly AdfNode[]; readonly marker: string };
  // What is still to be written, the last first.
  const open: Work[] = [{ node: root }];
  let text = '';
  let afterTask = false;
  const add = (block: string, task = false) => {
    if (block === '') return;
    // Tasks that follow each other are one list.
    if (text !== '') text += task && afterTask ? '\n' : '\n\n';
    text += block;
    afterTask = task;
  };
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    if ('run' in next) {
      const line = next.run.length === 0 ? '' : escapeLineStarts(inlineOf(next.run, ctx));
      if (next.marker === '') add(line);
      else add(markedItem(next.marker, line), true);
      continue;
    }
    const { node } = next;
    const children = childrenOf(node);
    let marker = node.type === 'taskItem' ? taskMarker(node) : '';
    if (FLAT_BLOCKS.has(node.type) || (children.length === 0 && marker === '')) {
      for (const block of blockOf(node, MAX_DEPTH, ctx)) add(block);
      continue;
    }
    for (const title of titleOf(node)) add(title);
    const inside: Work[] = [];
    let run: AdfNode[] = [];
    const flush = () => {
      if (run.length > 0 || marker !== '') inside.push({ run, marker });
      run = [];
      marker = '';
    };
    for (const child of children) {
      if (INLINE.has(child.type)) run.push(child);
      else {
        flush();
        inside.push({ node: child });
      }
    }
    flush();
    for (let index = inside.length - 1; index >= 0; index -= 1) open.push(inside[index] as Work);
  }
  return text === '' ? [] : [text];
}

function blockOf(node: AdfNode, depth: number, ctx: Context): string[] {
  const { lose } = ctx;
  if (depth > MAX_DEPTH) {
    lose('nesting too deep, written without the deeper levels');
    return flatBlocks(node, ctx);
  }
  const kids = () => childrenOf(node);
  switch (node.type) {
    case 'paragraph': {
      const text = paragraphText(node, ctx);
      return text === '' ? [] : [text];
    }
    case 'heading': {
      const raw = attr(node, 'level');
      const level = typeof raw === 'number' ? Math.min(6, Math.max(1, Math.trunc(raw))) : 1;
      const text = inlineOf(kids(), { ...ctx, flat: true }).replace(/\n/g, ' ');
      return text === '' ? [] : [`${'#'.repeat(level)} ${text}`];
    }
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
    case 'decisionList':
      return listOf(node, depth, ctx);
    case 'codeBlock': {
      const text = codeText(node)
        .replace(CONTROL, '')
        // The look-behind: without it a long run of empty lines inside the code is read again from each of them.
        .replace(/(?<!\n)\n+$/, '');
      // A table cell is one line. A fence joined into it ends at the first run of as many backticks, and what follows is
      // Markdown again, so there the code is a code span, whose fence is longer than every run inside.
      if (ctx.flat) {
        lose('code block in a table cell written as inline code');
        return text === '' ? [] : [codeSpan(text)];
      }
      const language = stringAttr(node, 'language').toLowerCase();
      const info = /^[a-z0-9_+-]{1,30}$/.test(language) ? language : '';
      // Not `Math.max(...)`: one argument for each fence line of the code overflows the stack.
      const longest = (text.match(/^ {0,3}`{3,}/gm) ?? []).reduce((most, run) => Math.max(most, run.trim().length), 2);
      const fence = '`'.repeat(longest + 1);
      return [`${fence}${info}\n${text}\n${fence}`];
    }
    case 'blockquote':
      return quote(blocksOf(node.content, depth, ctx));
    case 'panel':
      lose('panel shown as a quote');
      return quote(blocksOf(node.content, depth, ctx));
    case 'rule':
      return ['---'];
    case 'table':
      return tableOf(node, depth, ctx);
    case 'mediaSingle':
    case 'mediaGroup':
      return blocksOf(node.content, depth, ctx);
    case 'media':
      return [mediaNote(node, ctx)];
    case 'caption':
      return blocksOf([{ type: 'paragraph', content: node.content }], depth, ctx);
    case 'blockCard':
    case 'embedCard': {
      const text = inlineOf([node], ctx);
      return text === '' ? [] : [text];
    }
    case 'expand':
    case 'nestedExpand':
      return [...titleOf(node), ...blocksOf(node.content, depth, ctx)];
    case 'layoutSection':
    case 'layoutColumn':
    case 'bodiedExtension':
      if (node.type === 'bodiedExtension')
        lose(`macro "${stringAttr(node, 'extensionKey') || 'unknown'}" read as text`);
      return blocksOf(node.content, depth, ctx);
    case 'extension': {
      lose(`macro "${stringAttr(node, 'extensionKey') || 'unknown'}" read as text`);
      const text = stringAttr(node, 'text');
      return text === '' ? [] : [escapeLineStarts(escapeText(text))];
    }
    default: {
      lose(`node "${node.type}" read as text`);
      const inner = childrenOf(node);
      if (inner.length > 0) return blocksOf(node.content, depth, ctx);
      const text = escapeText(plainText(node)).trim();
      return text === '' ? [] : [escapeLineStarts(text)];
    }
  }
}

const quote = (blocks: readonly string[]): string[] => {
  const text = joinBlocks(blocks);
  if (text === '') return [];
  return [
    text
      .split('\n')
      .map((line) => (line === '' ? '>' : `> ${line}`))
      .join('\n'),
  ];
};

function listOf(node: AdfNode, depth: number, ctx: Context): string[] {
  const ordered = node.type === 'orderedList';
  const rawStart = attr(node, 'order');
  const start = typeof rawStart === 'number' && rawStart >= 0 && rawStart <= 999_999_999 ? Math.trunc(rawStart) : 1;
  const items: string[] = [];
  let number = start;
  let any = false;
  for (const item of childrenOf(node)) {
    const isTask = item.type === 'taskItem';
    if (item.type !== 'listItem' && item.type !== 'taskItem' && item.type !== 'decisionItem') {
      // A task list may hold a nested task list next to its items: it goes under the item before it.
      if (item.type === 'taskList' && items.length > 0) {
        // Through `blockOf`, for its limit on depth: a list that calls itself has none.
        const nested = blockOf(item, depth + 1, ctx).join('\n');
        items[items.length - 1] = `${items[items.length - 1]}\n${indentLines(nested, '  ')}`;
        continue;
      }
      ctx.lose(`node "${item.type}" read as text`);
    }
    const body = itemBody(item, depth, ctx);
    let marker = '- ';
    if (ordered) marker = `${number}. `;
    if (isTask) marker = taskMarker(item);
    number += 1;
    any = true;
    items.push(markedItem(marker, body));
  }
  return any ? [items.join('\n')] : [];
}

/** The text of one list item: its paragraphs, a nested list straight under the line before it. */
function itemBody(item: AdfNode, depth: number, ctx: Context): string {
  const blocks = blocksOf(item.content, depth, ctx);
  const isList = (block: string) => /^(?:[-+*]|\d+[.)]) /.test(block);
  let text = '';
  blocks.forEach((block, index) => {
    if (index === 0) text = block;
    else text += `${isList(block) && !isList(blocks[index - 1] ?? '') ? '\n' : '\n\n'}${block}`;
  });
  return text;
}

/** One line from the blocks of a table cell: a cell holds a line of text in Markdown. */
function cellText(cell: AdfNode, depth: number, ctx: Context): string {
  const blocks = blocksOf(cell.content, depth, { ...ctx, flat: true, inCell: true });
  // Not `/\s*\n\s*/`: it is quadratic on a long run of spaces.
  return (
    blocks
      .join(' ')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .join(' ')
      // A pipe stays in its cell with an odd number of backslashes before it (parsers differ on an even one). Text has its
      // backslashes escaped, so one more does it; code does not, and may need two: one then shows, but nothing splits.
      // The look-behind: without it a long run of backslashes is read again from each of them.
      .replace(/(?<!\\)\\*\|/g, (run) => {
        const slashes = run.slice(0, -1);
        if (slashes.length % 2 === 0) return `${slashes}\\|`;
        ctx.lose('backslash added before a pipe in a table cell');
        return `${slashes}\\\\|`;
      })
      .trim()
  );
}

/** A table that cannot be one: the content of its cells, one block after another. */
const cellBlocks = (rows: readonly (readonly AdfNode[])[], depth: number, ctx: Context): string[] =>
  rows.flat().flatMap((cell) => blocksOf(cell.content, depth + 1, ctx));

/** How many columns a cell takes. */
const columnsOf = (cell: AdfNode): number => {
  const colspan = attr(cell, 'colspan');
  return typeof colspan === 'number' && colspan > 1 ? Math.min(Math.trunc(colspan), 50) : 1;
};

function tableOf(node: AdfNode, depth: number, ctx: Context): string[] {
  const rows = childrenOf(node)
    .filter((row) => row.type === 'tableRow')
    .map((row) => childrenOf(row).filter((cell) => cell.type === 'tableCell' || cell.type === 'tableHeader'));
  if (rows.length === 0) return blocksOf(node.content, depth, ctx);
  // A cell is one line, so a table in it would show its pipes as text, and each level of cells would escape them again.
  if (ctx.inCell) {
    ctx.lose('table inside a table cell, written without its rows and columns');
    return cellBlocks(rows, depth, ctx);
  }
  // Counted before any cell is made: the grid that is too large is never built.
  const columns = rows.reduce(
    (most, cells) =>
      Math.max(
        most,
        cells.reduce((sum, cell) => sum + columnsOf(cell), 0),
      ),
    1,
  );
  const nodes = rows.reduce((sum, cells) => sum + 1 + cells.length, 0);
  if (rows.length * columns > Math.max(FREE_GRID, GRID_PER_NODE * nodes)) {
    ctx.lose('table with too many empty cells, written without its rows and columns');
    return cellBlocks(rows, depth, ctx);
  }
  const grid = rows.map((cells) =>
    cells.flatMap((cell) => {
      const rowspan = attr(cell, 'rowspan');
      const span = columnsOf(cell);
      if (span > 1 || (typeof rowspan === 'number' && rowspan > 1)) ctx.lose('merged table cells split');
      return [cellText(cell, depth + 1, ctx), ...Array.from({ length: span - 1 }, () => '')];
    }),
  );
  const full = grid.map((row) => [...row, ...Array.from({ length: columns - row.length }, () => '')]);
  // GFM wants a header row. A first row of header cells is it; otherwise the header is empty and every row is a body row.
  const firstIsHeader = (rows[0] ?? []).length > 0 && (rows[0] ?? []).every((cell) => cell.type === 'tableHeader');
  const header = firstIsHeader ? (full[0] ?? []) : Array.from({ length: columns }, () => '');
  const body = firstIsHeader ? full.slice(1) : full;
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`.replace(/(?<! ) {2,}\|/g, ' |');
  return [[line(header), line(Array.from({ length: columns }, () => '---')), ...body.map(line)].join('\n')];
}
