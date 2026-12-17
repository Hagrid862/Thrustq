/**
 * Finding issues by what a person types, in the local copy (F11, F12, #195, #118). One function, so `⌘K` and the `/`
 * search ask the same question. It reads the issues the store holds, so it works offline and never lists one the
 * person can't see: a project the sidebar would not list for them (`canSeeProject`) hides its issues even if the copy
 * still holds them. By title, by current ID and by an old ID (an issue that moved to another project), which comes
 * back with the key it had (`movedFrom`), and by words of the description and of the comments (#131), which come
 * back with the snippet around the match, always below the matches in a title or an ID.
 */
import {
  fold,
  hasIssueNumber,
  highlightWords,
  type MatchRange,
  makeSearchEntry,
  matchRanges,
  type SearchEntry,
  type SearchText,
  type SyncRow,
  searchNeedle,
  textMatch as sharedTextMatch,
  snippetWithRanges,
  titleRank,
} from '@thrustq/shared';
import { canSeeProject, parseIssueKey, type Query, selectIssueByKey, selectWorkspaceRole } from '../store';
import { issueKey } from './issue-key';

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
  match?: { field: 'description' | 'comment'; snippet: string; ranges: MatchRange[] };
  /** Where the typed words are in the title, to mark them. Not set for an old ID, which is no match in the title. */
  titleRanges?: MatchRange[];
};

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

/**
 * The folded text of an issue, made once per row. Rows are replaced, not changed, when an issue changes, so a
 * `WeakMap` on the row is always current and lets go of rows that left the copy.
 */
const entries = new WeakMap<SyncRow<'issue'>, SearchEntry>();

function entryOf(issue: SyncRow<'issue'>, prefix: string): SearchEntry {
  let entry = entries.get(issue);
  if (!entry || entry.prefix !== prefix) {
    // `WEB-?` is no ID to type: an issue the server hasn't numbered is found by its title only.
    entry = makeSearchEntry(issue.title, prefix, hasIssueNumber(issue) ? issueKey(prefix, issue) : null);
    entries.set(issue, entry);
  }
  return entry;
}

/** The comments of an issue, newest first, with their text folded once per row. */
function* commentsNewestFirst(query: Query, issueId: string): Generator<SearchText> {
  const commentIds = query.ids('commentsByIssue', issueId);
  for (let i = commentIds.length - 1; i >= 0; i--) {
    const comment = query.peek('comment', commentIds[i] as string);
    if (comment) yield { text: comment.body, folded: commentText(comment) };
  }
}

const textMatch = (query: Query, issue: SyncRow<'issue'>, entry: SearchEntry, words: readonly string[]) =>
  sharedTextMatch(issue.description, entry, words, commentsNewestFirst(query, issue.id));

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
  const needle = searchNeedle(text);
  if (!needle) return [];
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
    const rank = titleRank(entry, number(issue), needle);
    if (rank !== null) {
      found.push({ hit: { issue, project, key: issueKey(project.prefix, issue) }, rank });
      continue;
    }
    const text = textMatch(query, issue, entry, needle.words);
    if (text) found.push({ hit: { issue, project, key: issueKey(project.prefix, issue) }, rank: text.rank, text });
  }

  // An old ID (the issue moved, D4) is typed whole: `web-9` finds the issue that was WEB-9, on top like a current ID.
  // The issue must be one the person can see, like every other hit, so a moved private issue stays hidden.
  const old = needle.words.length === 1 ? selectIssueByKey(query, needle.text) : null;
  const oldProject = old?.moved ? visible(old.issue.project_id) : null;
  if (old?.moved && oldProject) {
    const { prefix, number } = parseIssueKey(needle.text) as { prefix: string; number: number };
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
  // The snippets and the marks are made for the listed hits only: cutting and folding cost more than finding.
  const marked = highlightWords(needle);
  return found.slice(0, limit).map(({ hit, text }) => {
    if (text) hit.match = { field: text.field, ...snippetWithRanges(text.text, text.words, text.folded) };
    if (!hit.movedFrom) hit.titleRanges = matchRanges(hit.issue.title, marked);
    return hit;
  });
}
