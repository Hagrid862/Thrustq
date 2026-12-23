import type { GitLinkRelation } from '@thrustq/shared';

// Which issues a pull request or a commit names, and how (docs/guides/github.md, "Linking"; Linear's rules).
//
// - An issue ID is a project prefix, `-` and a number: `WEB-42`, in any case.
// - A magic word before an ID, or before a list of IDs, says how they relate: closing words (`fixes`), non-closing words
//   (`part of`), relation words (`related to`), and `skip` or `ignore`, which unlinks.
// - In a pull request's branch name and title an ID links without a magic word, as closing. A description and a commit
//   message need one.

/** The most IDs one delivery field names. More is not a description of work. */
const MAX_KEYS = 50;
/** The most of a text that is read. GitHub's own limit for a description is 65,536 characters. */
const MAX_TEXT = 100_000;

const CLOSING = [
  'close',
  'closes',
  'closed',
  'closing',
  'fix',
  'fixes',
  'fixed',
  'fixing',
  'resolve',
  'resolves',
  'resolved',
  'resolving',
  'complete',
  'completes',
  'completed',
  'completing',
  'implement',
  'implements',
  'implemented',
  'implementing',
  'thrustq issue',
  'linear issue',
];
const CONTRIBUTES = ['ref', 'refs', 'references', 'part of', 'contributes to', 'toward', 'towards'];
const RELATED = ['relates to', 'related to'];
const SKIP = ['skip', 'ignore'];

type Meaning = GitLinkRelation | 'skip';

const MEANING = new Map<string, Meaning>([
  ...CLOSING.map((word) => [word, 'closes'] as const),
  ...CONTRIBUTES.map((word) => [word, 'contributes'] as const),
  ...RELATED.map((word) => [word, 'related'] as const),
  ...SKIP.map((word) => [word, 'skip'] as const),
]);

/** Longer words first, so `closes` is not read as `close`. */
const WORDS = [...MEANING.keys()]
  .sort((a, b) => b.length - a.length)
  .map((word) => word.replaceAll(' ', '[ \\t]+'))
  .join('|');

const KEY = '[A-Za-z]{2,5}-[1-9][0-9]{0,8}(?![A-Za-z0-9])';

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A comment, a fenced block or a span of code. Whichever opens first holds what is in it: `` `<!--` `` is code. */
const NOT_READ = /<!--[\s\S]*?(?:-->|$)|```[\s\S]*?(?:```|$)|`[^`\n]*`/g;

/** Comments and code are not read: a pull request template says `<!-- Fixes ABC-123 -->`. */
function readable(text: string): string {
  return text.slice(0, MAX_TEXT).replace(NOT_READ, ' ');
}

export interface References {
  /** The IDs named, upper case, each with its strongest relation. */
  readonly links: ReadonlyMap<string, GitLinkRelation>;
  /** IDs a `skip` or `ignore` takes out, whatever else names them. */
  readonly skipped: ReadonlySet<string>;
}

const STRENGTH: Record<GitLinkRelation, number> = { closes: 3, contributes: 2, related: 1 };

export interface ParserOptions {
  /** `https://app.example.com/{workspace}/issue/`, so a link to an issue counts as its ID. */
  readonly issueUrlBase: string;
}

/** The IDs after each magic word of `text`: `fixes WEB-1, API-2 and WEB-3`. */
function explicit(text: string, options: ParserOptions): [string, Meaning][] {
  const magic = new RegExp(`(?<![\\w-])(${WORDS})(?![\\w-])[ \\t]*:?\\s*`, 'gi');
  // One ID: bare, or as the address of the issue, with or without the brackets of a Markdown link.
  const reference = new RegExp(`[\\[<]?(?:${escaped(options.issueUrlBase)})?(${KEY})(?:/[^\\s)\\]>,]*)?[\\]>]?`, 'iy');
  // The first character a separator needs is never optional, so a long run of spaces is read once.
  const separator = /(?:[ \t]*(?:,[ \t\r\n]*(?:and\b)?|&|\band\b)[ \t\r\n]*|[ \t]+)/iy;
  const found: [string, Meaning][] = [];
  for (const match of text.matchAll(magic)) {
    const meaning = MEANING.get((match[1] as string).toLowerCase().replace(/[ \t]+/g, ' '));
    if (!meaning) continue;
    let at = match.index + match[0].length;
    while (found.length < MAX_KEYS) {
      reference.lastIndex = at;
      const next = reference.exec(text);
      if (!next?.[1]) break;
      found.push([next[1].toUpperCase(), meaning]);
      at = reference.lastIndex;
      separator.lastIndex = at;
      if (!separator.exec(text)) break;
      at = separator.lastIndex;
    }
  }
  return found;
}

/** Every ID in `text`, with or without a magic word. */
function mentioned(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(new RegExp(`(?<![A-Za-z0-9])${KEY}`, 'g'))) {
    found.push(match[0].toUpperCase());
    if (found.length === MAX_KEYS) break;
  }
  return found;
}

function collect(named: readonly [string, Meaning][], implicit: readonly string[]): References {
  const links = new Map<string, GitLinkRelation>();
  const skipped = new Set<string>();
  for (const [key, meaning] of named) {
    if (meaning === 'skip') skipped.add(key);
    else {
      const current = links.get(key);
      if (!current || STRENGTH[meaning] > STRENGTH[current]) links.set(key, meaning);
    }
  }
  // A magic word says more than a mention: `part of WEB-1` stays non-closing though the branch names WEB-1.
  for (const key of implicit) if (!links.has(key)) links.set(key, 'closes');
  for (const key of skipped) links.delete(key);
  return { links, skipped };
}

export function pullRequestReferences(
  pullRequest: { title: string; body: string; branch: string },
  options: ParserOptions,
): References {
  const title = readable(pullRequest.title);
  const body = readable(pullRequest.body);
  return collect(
    [...explicit(title, options), ...explicit(body, options)],
    [...mentioned(pullRequest.branch.slice(0, MAX_TEXT)), ...mentioned(title)],
  );
}

export function commitReferences(message: string, options: ParserOptions): References {
  return collect(explicit(readable(message), options), []);
}
