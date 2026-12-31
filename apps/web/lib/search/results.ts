/**
 * What the search page (#706) lists: the issues the words and the filters find, and the projects the words find. Pure
 * selectors over the local copy, so it works offline and lists only what the person may see.
 */
import { fold, hasSearchFilters, type MatchRange, matchRanges, parseSearchQuery, type SyncRow } from '@thrustq/shared';
import { useFilterClockKey } from '../filters/clock';
import { filtersKey, type IssueFilters, isFiltering } from '../filters/model';
import { issueKey } from '../issue/issue-key';
import { type IssueHit, searchIssues } from '../issue/search';
import { canSeeProject, issueFilterTest, type Query, selectWorkspaceRole, useQuery, useStorePartial } from '../store';

/** How many issues are drawn at first, and how many more "Show more" adds: the list is not virtualized. */
export const SEARCH_PAGE_SIZE = 50;
export const PROJECT_HIT_LIMIT = 8;

export type ProjectHit = {
  project: SyncRow<'project'>;
  teamName: string;
  nameRanges: MatchRange[];
};

export type SearchResults = {
  issues: readonly IssueHit[];
  /** How many issues the words and the filters find in all: every one the person sees while nothing narrows them. */
  total: number;
  projects: readonly ProjectHit[];
  /** How many projects the words find in all; `projects` holds the first ones. */
  projectTotal: number;
};

const NOTHING: SearchResults = { issues: [], total: 0, projects: [], projectTotal: 0 };

const words = (text: string) => fold(text).split(/\s+/).filter(Boolean);

/**
 * The projects whose name, prefix or description has every word typed, best first: a name that starts with the text, a
 * name or a prefix that has the words, then the description. Archived ones come last.
 */
export function searchProjects(query: Query, userId: string, text: string): ProjectHit[] {
  const wanted = words(text);
  if (wanted.length === 0) return [];
  const role = selectWorkspaceRole(query, userId);
  if (role === null) return [];
  const typed = wanted.join(' ');
  const found: { hit: ProjectHit; rank: number }[] = [];
  for (const project of query.rows('project')) {
    if (!canSeeProject(query, project, userId, role)) continue;
    const name = fold(project.name);
    const named = `${name} ${fold(project.prefix)}`;
    const all = `${named} ${fold(project.description)}`;
    if (!wanted.every((word) => all.includes(word))) continue;
    const rank = name.startsWith(typed) ? 0 : wanted.every((word) => named.includes(word)) ? 1 : 2;
    found.push({
      hit: {
        project,
        teamName: query.row('team', project.team_id)?.name ?? '',
        nameRanges: matchRanges(project.name, wanted),
      },
      rank: rank + (project.archived_at === null ? 0 : 3),
    });
  }
  return found
    .sort((a, b) => a.rank - b.rank || a.hit.project.name.localeCompare(b.hit.project.name))
    .map(({ hit }) => hit);
}

/** Every issue the person sees that passes `keep`, with its project. */
function visibleIssues(query: Query, userId: string, keep: (issue: SyncRow<'issue'>) => boolean) {
  const role = selectWorkspaceRole(query, userId);
  if (role === null) return [];
  const projects = new Map<string, SyncRow<'project'> | null>();
  const found: { issue: SyncRow<'issue'>; project: SyncRow<'project'> }[] = [];
  for (const issue of query.rows('issue')) {
    let project = projects.get(issue.project_id);
    if (project === undefined) {
      const row = query.row('project', issue.project_id);
      project = row && canSeeProject(query, row, userId, role) ? row : null;
      projects.set(issue.project_id, project);
    }
    if (project && keep(issue)) found.push({ issue, project });
  }
  return found;
}

export function selectSearchResults(
  query: Query,
  userId: string,
  { text, filters, limit }: { text: string; filters: IssueFilters; limit: number },
): SearchResults {
  const typed = text.trim();
  const filtered = isFiltering(filters);
  const keep = issueFilterTest(query, filters);
  if (typed) {
    let total = 0;
    const issues = searchIssues(query, userId, typed, {
      limit,
      keep: filtered ? keep : undefined,
      onFound: (count) => {
        total = count;
      },
    });
    // Typed filters (`status:done`) are about issues: with them, no projects.
    const projects = hasSearchFilters(parseSearchQuery(typed)) ? [] : searchProjects(query, userId, typed);
    return { issues, total, projects: projects.slice(0, PROJECT_HIT_LIMIT), projectTotal: projects.length };
  }
  const found = visibleIssues(query, userId, keep);
  // Nothing typed and no filter: nothing is listed, but the panel's "Show N issues" still counts.
  if (!filtered) return { ...NOTHING, total: found.length };
  const issues = found
    .sort((a, b) => b.issue.updated_at.localeCompare(a.issue.updated_at) || a.issue.id.localeCompare(b.issue.id))
    .slice(0, limit)
    .map(({ issue, project }) => ({ issue, project, key: issueKey(project.prefix, issue) }));
  return { ...NOTHING, issues, total: found.length };
}

export function useSearchResults(
  userId: string | null,
  text: string,
  filters: IssueFilters,
  limit: number,
): SearchResults {
  const clock = useFilterClockKey(filters);
  // Comments and old IDs are read from the local copy after the rest: the results are looked for again when they are.
  const partial = useStorePartial();
  const key = `search-page:${userId}:${limit}:${partial}:${clock}:${filtersKey(filters)}:${text.trim()}`;
  return useQuery(key, (query) => (userId ? selectSearchResults(query, userId, { text, filters, limit }) : NOTHING));
}
