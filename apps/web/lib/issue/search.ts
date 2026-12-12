/**
 * Finding issues by what a person types, in the local copy (F11, F12, #195, #118). One function, so `⌘K` and the `/`
 * search ask the same question. It reads the issues the store holds, so it works offline and never lists one the
 * person can't see: a project the sidebar would not list for them (`canSeeProject`) hides its issues even if the copy
 * still holds them. By title, by current ID and by an old ID (an issue that moved to another project), which comes
 * back with the key it had (`movedFrom`).
 */
import { hasIssueNumber, type SyncRow } from '@thrustq/shared';
import { fold } from '../fold';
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
};

type Entry = { prefix: string; title: string; titleWords: string[]; key: string };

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

/** A word that reads as an ID: `web-4`, `web-` or `42`. Other words only look in the title. */
const idLike = /^(?:[a-z]+-\d*|\d+)$/;

/**
 * How well an issue matches, lower is better, `null` when it doesn't: `0` the typed ID is this issue's, `1` it starts
 * the issue's ID (or is its number), `2` the title starts with the text, `3` every word starts a word of the title,
 * `4` every word is somewhere in the title (or starts the ID). A text of several words needs every word to match.
 */
function rankOf(entry: Entry, number: string | null, text: string, words: readonly string[]): number | null {
  if (words.length === 1 && idLike.test(text)) {
    if (entry.key === text || number === text) return 0;
    if (entry.key.startsWith(text) || number?.startsWith(text)) return 1;
  }
  const matches = words.every(
    (word) => entry.title.includes(word) || (idLike.test(word) && entry.key.startsWith(word)),
  );
  if (!matches) return null;
  if (entry.title.startsWith(text)) return 2;
  return words.every((word) => entry.titleWords.some((candidate) => candidate.startsWith(word))) ? 3 : 4;
}

/**
 * The issues of the local copy that `text` finds, best first: by ID (`web-42`, `web-4`, `42`) and by words of the
 * title, folded the way names are everywhere (accents and case don't count). Equal matches come newest-updated first,
 * so what was worked on last is on top. Empty text finds nothing. At most `limit` issues come back.
 *
 * It scans the copy once per call, with each issue's text folded once for as long as the issue is unchanged: about
 * a millisecond for a thousand issues (the test measures it).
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

  const found: { hit: IssueHit; rank: number }[] = [];
  for (const issue of query.rows('issue')) {
    const project = visible(issue.project_id);
    if (!project) continue;
    const entry = entryOf(issue, project.prefix);
    const rank = rankOf(entry, hasIssueNumber(issue) ? String(issue.number) : null, needle, words);
    if (rank !== null) found.push({ hit: { issue, project, key: issueKey(project.prefix, issue) }, rank });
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
  return found.slice(0, limit).map((entry) => entry.hit);
}
