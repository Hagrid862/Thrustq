/**
 * Finding issues by what a person types, in the local copy (F11, F12, #195, #118). One function, so `⌘K` and the `/`
 * search ask the same question. It reads the issues the store holds, so it works offline and never lists one the
 * person can't see: a project the sidebar would not list for them (`canSeeProject`) hides its issues even if the copy
 * still holds them. By title, by current ID and by an old ID (an issue that moved to another project), which comes
 * back with the key it had (`movedFrom`), and by words of the description and of the comments (#131), which come
 * back with the snippet around the match, always below the matches in a title or an ID. Filters typed with the words
 * (`status:done assignee:me`, `search-query.ts`) narrow what is found, and when few issues have the words as typed, the
 * ones that have them with a typo follow.
 */
import {
  canForgiveTypos,
  fold,
  hasIssueNumber,
  hasSearchFilters,
  highlightWords,
  ISSUE_FILTER_NESTED_VERSION,
  type MatchRange,
  MIN_TEXT_WORD,
  makeSearchEntry,
  matchRanges,
  parseSearchQuery,
  type SearchCatalog,
  type SearchEntry,
  type SearchQueryParts,
  type SearchText,
  type SyncRow,
  searchFilter,
  searchNeedle,
  textMatch as sharedTextMatch,
  snippetWithRanges,
  type TextMatch,
  TYPO_BELOW,
  titleRank,
  typoMatch,
} from '@thrustq/shared';
import {
  canSeeProject,
  issueFilterTest,
  parseIssueKey,
  type Query,
  selectIssueByKey,
  selectWorkspaceRole,
} from '../store';
import { compareCreated } from '../store/indexes';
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

/**
 * A comment's body with its folded form, folded when a search first reads it and kept with the row (rows are replaced
 * when a comment is edited, like issues).
 */
class CommentText implements SearchText {
  private made: string | undefined;

  constructor(readonly text: string) {}

  get folded(): string {
    this.made ??= fold(this.text);
    return this.made;
  }
}

const commentTexts = new WeakMap<SyncRow<'comment'>, CommentText>();

function commentText(comment: SyncRow<'comment'>): CommentText {
  let text = commentTexts.get(comment);
  if (text === undefined) {
    text = new CommentText(comment.body);
    commentTexts.set(comment, text);
  }
  return text;
}

/**
 * Each issue's comment texts, newest first, made once per state of the comments (the store hands out the same array
 * until one of them changes). A search asks for them issue by issue, so that must be one map lookup: asking the store
 * for each issue's comments costs more than the search itself at tens of thousands of issues.
 */
const commentGroups = new WeakMap<readonly SyncRow<'comment'>[], ReadonlyMap<string, readonly CommentText[]>>();

const NO_COMMENTS: readonly CommentText[] = [];

function commentTextsByIssue(query: Query): ReadonlyMap<string, readonly CommentText[]> {
  const comments = query.rows('comment');
  let groups = commentGroups.get(comments);
  if (!groups) {
    const rows = new Map<string, SyncRow<'comment'>[]>();
    for (const comment of comments) {
      const group = rows.get(comment.issue_id);
      if (group) group.push(comment);
      else rows.set(comment.issue_id, [comment]);
    }
    groups = new Map(
      [...rows].map(([issueId, group]) => [issueId, group.sort((a, b) => compareCreated(b, a)).map(commentText)]),
    );
    commentGroups.set(comments, groups);
  }
  return groups;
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

/** The names the typed filters are read against: the local copy holds only what the person may see. */
function catalogOf(query: Query, userId: string): SearchCatalog {
  return {
    userId,
    members: query.rows('workspace_member').flatMap((member) => {
      const user = member.removed_at === null ? query.row('user', member.user_id) : undefined;
      return user ? [{ id: user.id, name: user.name ?? '', email: user.email }] : [];
    }),
    labels: query.rows('label'),
    projects: query.rows('project'),
    teamStatuses: query.rows('team_status'),
  };
}

/** Whether an issue passes the filters typed with the search; null when none was typed. */
function typedFilterTest(query: Query, userId: string, typed: SearchQueryParts) {
  // The lists are read only when a filter was typed.
  if (!hasSearchFilters(typed)) return null;
  const filter = searchFilter(typed, catalogOf(query, userId));
  return filter && issueFilterTest(query, { version: ISSUE_FILTER_NESTED_VERSION, ...filter });
}

/**
 * Whether an issue's title or ID has what was typed, the way the search matches them: what "Find in view" narrows a
 * list by (#706). Empty text keeps every issue.
 */
export function issueTextTest(query: Query, text: string): (issue: SyncRow<'issue'>) => boolean {
  const needle = searchNeedle(text);
  if (!needle) return () => true;
  return (issue) => {
    const prefix = query.row('project', issue.project_id)?.prefix ?? '';
    const number = hasIssueNumber(issue) ? String(issue.number) : null;
    return titleRank(entryOf(issue, prefix), number, needle) !== null;
  };
}

/**
 * The issues of the local copy that `text` finds, best first: by ID (`web-42`, `web-4`, `42`) and by words of the
 * title, folded the way names are everywhere (accents and case don't count). Equal matches come newest-updated first,
 * so what was worked on last is on top. Empty text finds nothing. At most `limit` issues come back.
 *
 * It scans the copy once per call, with each issue's text (title, and description and comments once a search needs
 * them) folded once for as long as the row is unchanged: about a millisecond for a thousand issues when titles decide
 * it (the test measures it, with descriptions and comments too). Words of one letter only look in titles and IDs.
 * `keep` leaves issues out before they are matched and counted (the filters of the search page).
 */
export function searchIssues(
  query: Query,
  userId: string,
  text: string,
  {
    limit = ISSUE_JUMP_LIMIT,
    keep,
    onFound,
  }: {
    limit?: number;
    keep?: (issue: SyncRow<'issue'>) => boolean;
    /** Told how many issues were found, the ones past `limit` included. */
    onFound?: (count: number) => void;
  } = {},
): IssueHit[] {
  const typed = parseSearchQuery(text);
  const needle = searchNeedle(typed.text);
  const role = selectWorkspaceRole(query, userId);
  if (role === null) return [];
  const passes = typedFilterTest(query, userId, typed);
  if (!needle && !passes) return [];
  const wanted = (issue: SyncRow<'issue'>) => (!keep || keep(issue)) && (!passes || passes(issue));
  const projects = new Map<string, SyncRow<'project'> | null>();
  const visible = (projectId: string) => {
    if (!projects.has(projectId)) {
      const project = query.row('project', projectId);
      projects.set(projectId, project && canSeeProject(query, project, userId, role) ? project : null);
    }
    return projects.get(projectId) ?? null;
  };

  // Filters alone list what they keep, the last updated first.
  if (!needle) {
    const listed: IssueHit[] = [];
    for (const issue of query.rows('issue')) {
      const project = visible(issue.project_id);
      if (project && wanted(issue)) listed.push({ issue, project, key: issueKey(project.prefix, issue) });
    }
    listed.sort((a, b) => b.issue.updated_at.localeCompare(a.issue.updated_at) || a.issue.id.localeCompare(b.issue.id));
    onFound?.(listed.length);
    return listed.slice(0, limit);
  }

  // A word of one letter looks in no description or comment, so a text of such words reads no comment.
  const comments = needle.words.some((word) => word.length >= MIN_TEXT_WORD) ? commentTextsByIssue(query) : null;

  const found: { hit: IssueHit; rank: number; text?: TextMatch; titleWords?: string[] }[] = [];
  /** The issues the words as typed don't find, for the look with typos. */
  const missed: { issue: SyncRow<'issue'>; project: SyncRow<'project'> }[] = [];
  const number = (issue: SyncRow<'issue'>) => (hasIssueNumber(issue) ? String(issue.number) : null);
  for (const issue of query.rows('issue')) {
    const project = visible(issue.project_id);
    if (!project || !wanted(issue)) continue;
    const entry = entryOf(issue, project.prefix);
    const rank = titleRank(entry, number(issue), needle);
    if (rank !== null) {
      found.push({ hit: { issue, project, key: issueKey(project.prefix, issue) }, rank });
      continue;
    }
    const text = sharedTextMatch(issue.description, entry, needle.words, comments?.get(issue.id) ?? NO_COMMENTS);
    if (text) found.push({ hit: { issue, project, key: issueKey(project.prefix, issue) }, rank: text.rank, text });
    else missed.push({ issue, project });
  }

  // An old ID (the issue moved, D4) is typed whole: `web-9` finds the issue that was WEB-9, on top like a current ID.
  // The issue must be one the person can see, like every other hit, so a moved private issue stays hidden.
  const old = needle.words.length === 1 ? selectIssueByKey(query, needle.text) : null;
  const oldProject = old?.moved && wanted(old.issue) ? visible(old.issue.project_id) : null;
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
  if (found.length < TYPO_BELOW && canForgiveTypos(needle)) {
    const listed = new Set(found.map((entry) => entry.hit.issue.id));
    for (const { issue, project } of missed) {
      if (listed.has(issue.id)) continue;
      const match = typoMatch(
        issue.description,
        entryOf(issue, project.prefix),
        needle,
        comments?.get(issue.id) ?? NO_COMMENTS,
      );
      if (!match) continue;
      found.push({
        hit: { issue, project, key: issueKey(project.prefix, issue) },
        rank: match.rank,
        text: match.text ?? undefined,
        titleWords: match.titleWords,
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
  onFound?.(found.length);
  // The snippets and the marks are made for the listed hits only: cutting and folding cost more than finding.
  const marked = highlightWords(needle);
  return found.slice(0, limit).map(({ hit, text, titleWords }) => {
    if (text) hit.match = { field: text.field, ...snippetWithRanges(text.text, text.words, text.folded) };
    if (!hit.movedFrom)
      hit.titleRanges = matchRanges(hit.issue.title, titleWords ? [...marked, ...titleWords] : marked);
    return hit;
  });
}
