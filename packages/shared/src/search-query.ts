// Filters typed into a search: `status:done assignee:ana label:bug project:WEB login`. `parseSearchQuery` splits what
// was typed into the words and the filters, and `searchFilter` turns the filters into the issue filter the panel and
// saved views use (`issue-filter.ts`), so the web app and the API narrow issues the same way.

import type { IssueFilterCondition, IssueFilterGroup } from './issue-filter.js';
import { fold } from './issue-search.js';
import { type IssueStatus, issueStatusSchema } from './issue-status.js';

export const SEARCH_FILTER_KEYS = ['status', 'assignee', 'label', 'project'] as const;
export type SearchFilterKey = (typeof SEARCH_FILTER_KEYS)[number];

export interface SearchQueryParts {
  /** What is left to look for. Empty when only filters were typed. */
  readonly text: string;
  /** The values of each filter, as typed. A key with no value yet (`status:`) is not listed. */
  readonly filters: Partial<Record<SearchFilterKey, string[]>>;
}

/** `key:value`, `key:"two words"`, several values with commas. Only the four keys: any other `word:` is text. */
const FILTER_TOKEN = /(^|\s)(status|assignee|label|project):((?:"[^"]*"?|[^\s,"]*)(?:,(?:"[^"]*"?|[^\s,"]*))*)/gi;
const VALUE = /"([^"]*)"?|([^,"]+)/g;

export function parseSearchQuery(typed: string): SearchQueryParts {
  const filters: Partial<Record<SearchFilterKey, string[]>> = {};
  const text = typed.replace(FILTER_TOKEN, (_token, space: string, key: string, list: string) => {
    for (const [, quoted, plain] of list.matchAll(VALUE)) {
      const value = (quoted ?? plain ?? '').trim();
      if (!value) continue;
      const name = key.toLowerCase() as SearchFilterKey;
      filters[name] ??= [];
      filters[name].push(value);
    }
    return space;
  });
  return { text: text.replace(/\s+/g, ' ').trim(), filters };
}

export const hasSearchFilters = (query: SearchQueryParts): boolean => Object.keys(query.filters).length > 0;

/** The names filter values are read against: only what the person may see. */
export interface SearchCatalog {
  readonly userId: string;
  readonly members: readonly { readonly id: string; readonly name: string; readonly email: string }[];
  readonly labels: readonly { readonly id: string; readonly name: string }[];
  readonly projects: readonly { readonly id: string; readonly name: string; readonly prefix: string }[];
  /** The statuses of the teams. */
  readonly teamStatuses: readonly { readonly id: string; readonly name: string }[];
}

/** An ID nothing has: what a value that names nothing stands for, so it finds no issue. */
const NOTHING = '00000000-0000-0000-0000-000000000000';

/** Case, accents, spaces, `-` and `_` don't count: `in-progress` is "In Progress". */
const loose = (text: string) => fold(text).replace(/[\s_-]+/g, '');

/** The entries whose names are the value; when there is none, those that start with it. */
function named<T>(entries: readonly T[], value: string, names: (entry: T) => readonly string[]): T[] {
  const wanted = loose(value);
  if (!wanted) return [];
  const exact = entries.filter((entry) => names(entry).some((name) => loose(name) === wanted));
  if (exact.length > 0) return exact;
  return entries.filter((entry) => names(entry).some((name) => loose(name).startsWith(wanted)));
}

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

/** "Any of these values"; a filter whose values name nothing keeps no issue. */
function anyOf(field: 'assignee' | 'label' | 'project', values: readonly (string | null)[]): IssueFilterCondition {
  const listed = values.length > 0 ? unique(values) : [NOTHING];
  return { field, op: 'is_any_of', values: listed as string[] };
}

/**
 * The issue filter of the typed filters, or null when none was typed. Values of one key are alternatives, different keys
 * all have to hold.
 *
 * - `status`: a status (`todo`, `in-progress`, `done`…) or the name of a team's status.
 * - `assignee`: `me`, `none`, a part of a name from its start, or the start of an e-mail address.
 * - `label`: a label's name, or its start. `project`: a prefix or a name, or its start.
 */
export function searchFilter(query: SearchQueryParts, catalog: SearchCatalog): IssueFilterGroup | null {
  if (!hasSearchFilters(query)) return null;
  const { status, assignee, label, project } = query.filters;
  const conditions: IssueFilterCondition[] = [];
  const groups: IssueFilterGroup[] = [];

  if (status) {
    const categories: IssueStatus[] = [];
    const teamStatuses: string[] = [];
    for (const value of status) {
      const category = issueStatusSchema.options.filter((option) => loose(option) === loose(value));
      if (category.length > 0) {
        categories.push(...category);
        continue;
      }
      const custom = named(catalog.teamStatuses, value, (entry) => [entry.name]);
      if (custom.length > 0) teamStatuses.push(...custom.map((entry) => entry.id));
      else categories.push(...issueStatusSchema.options.filter((option) => loose(option).startsWith(loose(value))));
    }
    const either: IssueFilterCondition[] = [];
    if (categories.length > 0) either.push({ field: 'status', op: 'is_any_of', values: unique(categories) });
    if (teamStatuses.length > 0 || categories.length === 0) {
      const values = teamStatuses.length > 0 ? unique(teamStatuses) : [NOTHING];
      either.push({ field: 'team_status', op: 'is_any_of', values });
    }
    groups.push({ match: 'any', conditions: either });
  }
  if (assignee) {
    const values = assignee.flatMap((value): (string | null)[] => {
      const word = loose(value.replace(/^@/, ''));
      if (word === 'me') return [catalog.userId];
      if (word === 'none') return [null];
      return named(catalog.members, value.replace(/^@/, ''), (member) => [
        member.name,
        ...member.name.split(/\s+/),
        member.email,
      ]).map((member) => member.id);
    });
    conditions.push(anyOf('assignee', values));
  }
  if (label) {
    const values = label.flatMap((value) => named(catalog.labels, value, (entry) => [entry.name]).map((l) => l.id));
    conditions.push(anyOf('label', values));
  }
  if (project) {
    const values = project.flatMap((value) =>
      named(catalog.projects, value, (entry) => [entry.prefix, entry.name]).map((entry) => entry.id),
    );
    conditions.push(anyOf('project', values));
  }
  return { match: 'all', conditions, ...(groups.length > 0 ? { groups } : {}) };
}
