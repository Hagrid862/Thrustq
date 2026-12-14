/**
 * Finding issues by what a person types, in the local copy (F11, F12, #195, #118). One function, so `⌘K` and the `/`
 * search ask the same question. It reads the issues the store holds, so it works offline and never lists one the
 * person can't see: a project the sidebar would not list for them (`canSeeProject`) hides its issues even if the copy
 * still holds them. By title, by current ID and by an old ID (an issue that moved to another project), which comes
 * back with the key it had (`movedFrom`), and by words of the description and of the comments (#131), which come
 * back with the snippet around the match, always below the matches in a title or an ID.
 */
import { hasIssueNumber, type SyncRow } from '@thrustq/shared';
import { fold } from '../fold';
import { canSeeProject, parseIssueKey, type Query, selectIssueByKey, selectWorkspaceRole } from '../store';
import { issueKey } from './issue-key';
import { snippetAround } from './search-snippet';

/** How many issues the menu lists: its list isn't virtualized (F11 shows no more than this, narrow the text). */
export const ISSUE_JUMP_LIMIT = 20;

export type IssueHit = {
  issue: SyncRow<'issue'>;
  project: SyncRow<'project'>;
  /** `WEB-42`, or `WEB-?` until the server numbers an issue created offline. */
  key: string;
  /** Set when the text was an old ID of this issue: that old ID (`WEB-9`), while `key` is where it lives now. */
  movedFrom?: string;
  /** Set when only the description or a comment has the words, never when the title or ID does. */
  match?: { field: 'description' | 'comment'; snippet: string };
};

/** `description` is folded when a search first needs it: most searches are decided by titles. */
type Entry = { prefix: string; title: string; titleWords: string[]; key: string; description?: string };

/** The folded body of a comment, made once per row (rows are replaced when a comment is edited, like issues). */
const commentTexts = new WeakMap<SyncRow<'comment'>, string>();

function commentText(comment: SyncRow<'comment'>): string {
  let text = commentTexts.get(comment);
  if (text === undefined) {
    text = fold(comment.body);
    commentTexts.set(comment, text);
  }
  return text;
}

/** A word needs this many characters to count in descriptions and comments: one letter is in nearly every text. */
const MIN_TEXT_WORD = 2;

/**
 * The folded text of an issue, made once per row. Rows are replaced, not changed, when an issue changes, so a
 * `WeakMap` on the row is always current and lets go of rows that left the copy.
 */
const entries = new WeakMap<SyncRow<'issue'>, Entry>();

function entryOf(issue: SyncRow<'issue'>, prefix: string): Entry {
  let entry = entries.get(issue);
  if (!entry || entry.prefix !== prefix) {
    const title = fold(issue.title);
    entry = {
      prefix,
      title,
      titleWords: title.split(/[\s\p{P}]+/u).filter(Boolean),
      // `WEB-?` is no ID to type: an issue the server hasn't numbered is found by its title only.
      key: hasIssueNumber(issue) ? fold(issueKey(prefix, issue)) : '',
    };
    entries.set(issue, entry);
  }
  return entry;
}

/** Titles the longer words of the query find, when its one-letter words don't: after rank 4, before the texts. */
const FALLBACK_RANK = 4;
/** Every word is in the title or the description. */
const TEXT_RANK = 5;
/** Every word is in the title, the description or one comment. */
const COMMENT_RANK = 6;

/** A word that reads as an ID: `web-4`, `web-` or `42`. Other words only look in the title. */
const idLike = /^(?:[a-z]+-\d*|\d+)$/;

const inTitle = (entry: Entry, word: string) =>
  entry.title.includes(word) || (idLike.test(word) && entry.key.startsWith(word));

/**
 * How well an issue matches, lower is better, `null` when it doesn't: `0` the typed ID is this issue's, `1` it starts
 * the issue's ID (or is its number), `2` the title starts with the text, `3` every word starts a word of the title,
 * `4` every word is somewhere in the title (or starts the ID). A text of several words needs every word to match.
 * Text matches (`TEXT_RANK`, `COMMENT_RANK`) are decided in `searchIssues`, below all of these.
 */
function rankOf(entry: Entry, number: string | null, text: string, words: readonly string[]): number | null {
  if (words.length === 1 && idLike.test(text)) {
    if (entry.key === text || number === text) return 0;
    if (entry.key.startsWith(text) || number?.startsWith(text)) return 1;
  }
  if (!words.every((word) => inTitle(entry, word))) return null;
  if (entry.title.startsWith(text)) return 2;
  return words.every((word) => entry.titleWords.some((candidate) => candidate.startsWith(word))) ? 3 : 4;
}

/**
 * The words of an issue's description, or of one of its comments, when no title or ID has them all (#131): `5` every
 * word is in the title or the description, `6` every word is in the title, the description or one comment (the newest
 * that has the rest). It names the text the words were found in; the snippet is cut later, for the hits that are listed
 * only, because cutting one costs more than finding the words.
 */
function textMatch(
  query: Query,
  issue: SyncRow<'issue'>,
  entry: Entry,
  words: readonly string[],
): { rank: number; field: 'description' | 'comment'; text: string; folded: string; words: string[] } | null {
  // A word of one letter is no reason for a text to match, and no reason against it ("fix a bug").
  const outsideTitle = words.filter((word) => word.length >= MIN_TEXT_WORD && !inTitle(entry, word));
  if (outsideTitle.length === 0) return null;
  entry.description ??= fold(issue.description);
  const description = entry.description;
  const inDescription = outsideTitle.filter((word) => description.includes(word));
  if (inDescription.length === outsideTitle.length) {
    return {
      rank: TEXT_RANK,
      field: 'description',
      text: issue.description,
      folded: description,
      words: inDescription,
    };
  }
  const rest = outsideTitle.filter((word) => !description.includes(word));
  const commentIds = query.ids('commentsByIssue', issue.id);
  for (let i = commentIds.length - 1; i >= 0; i--) {
    const comment = query.peek('comment', commentIds[i] as string);
    if (!comment) continue;
    const folded = commentText(comment);
    if (!rest.every((word) => folded.includes(word))) continue;
    return { rank: COMMENT_RANK, field: 'comment', text: comment.body, folded, words: rest };
  }
  return null;
}

/**
 * The issues of the local copy that `text` finds, best first: by ID (`web-42`, `web-4`, `42`) and by words of the
 * title, folded the way names are everywhere (accents and case don't count). Equal matches come newest-updated first,
 * so what was worked on last is on top. Empty text finds nothing. At most `limit` issues come back.
 *
 * It scans the copy once per call, with each issue's text (title, and description and comments once a search needs
 * them) folded once for as long as the row is unchanged: about a millisecond for a thousand issues when titles decide
 * it (the test measures it, with descriptions and comments too). Words of one letter only look in titles and IDs.
 */
export function searchIssues(
  query: Query,
  userId: string,
  text: string,
  { limit = ISSUE_JUMP_LIMIT }: { limit?: number } = {},
): IssueHit[] {
  const needle = fold(text).trim();
  if (!needle) return [];
  const words = needle.split(/\s+/);
  // Words of one letter count in a title ("sprint 4", "plan b"), but a query with one of them must still find the title
  // that lacks it ("fix a bug" finds "Fix login bug"): the issues the whole text finds come first, then the ones the
  // longer words find, between the title ranks and the text ranks. A text of such words alone has no other words.
  const significant = words.filter((word) => word.length >= MIN_TEXT_WORD);
  const fallback = significant.length > 0 && significant.length < words.length ? significant : null;
  const fallbackText = fallback?.join(' ') ?? '';
  const role = selectWorkspaceRole(query, userId);
  if (role === null) return [];

  const projects = new Map<string, SyncRow<'project'> | null>();
  const visible = (projectId: string) => {
    if (!projects.has(projectId)) {
      const project = query.row('project', projectId);
      projects.set(projectId, project && canSeeProject(query, project, userId, role) ? project : null);
    }
    return projects.get(projectId) ?? null;
  };

  const found: { hit: IssueHit; rank: number; text?: NonNullable<ReturnType<typeof textMatch>> }[] = [];
  const number = (issue: SyncRow<'issue'>) => (hasIssueNumber(issue) ? String(issue.number) : null);
  for (const issue of query.rows('issue')) {
    const project = visible(issue.project_id);
    if (!project) continue;
    const entry = entryOf(issue, project.prefix);
    let rank = rankOf(entry, number(issue), needle, words);
    if (rank === null && fallback) {
      const loose = rankOf(entry, number(issue), fallbackText, fallback);
      if (loose !== null) rank = FALLBACK_RANK + (loose + 1) / 10;
    }
    if (rank !== null) {
      found.push({ hit: { issue, project, key: issueKey(project.prefix, issue) }, rank });
      continue;
    }
    const text = textMatch(query, issue, entry, words);
    if (text) found.push({ hit: { issue, project, key: issueKey(project.prefix, issue) }, rank: text.rank, text });
  }

  // An old ID (the issue moved, D4) is typed whole: `web-9` finds the issue that was WEB-9, on top like a current ID.
  // The issue must be one the person can see, like every other hit, so a moved private issue stays hidden.
  const old = words.length === 1 ? selectIssueByKey(query, needle) : null;
  const oldProject = old?.moved ? visible(old.issue.project_id) : null;
  if (old?.moved && oldProject) {
    const { prefix, number } = parseIssueKey(needle) as { prefix: string; number: number };
    const movedFrom = `${prefix}-${number}`;
    const existing = found.find((entry) => entry.hit.issue.id === old.issue.id);
    if (existing) {
      existing.hit.movedFrom = movedFrom;
      existing.rank = 0;
      existing.text = undefined;
    } else {
      found.push({
        hit: { issue: old.issue, project: oldProject, key: issueKey(oldProject.prefix, old.issue), movedFrom },
        rank: 0,
      });
    }
  }
  found.sort(
    (a, b) =>
      a.rank - b.rank ||
      (a.hit.issue.updated_at < b.hit.issue.updated_at
        ? 1
        : a.hit.issue.updated_at > b.hit.issue.updated_at
          ? -1
          : 0) ||
      (a.hit.issue.id < b.hit.issue.id ? -1 : 1),
  );
  return found.slice(0, limit).map(({ hit, text }) => {
    if (text) hit.match = { field: text.field, snippet: snippetAround(text.text, text.words, text.folded) };
    return hit;
  });
}
