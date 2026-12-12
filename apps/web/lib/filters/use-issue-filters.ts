'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import {
  clearFilterField,
  EMPTY_FILTERS,
  FILTER_FIELDS,
  type FilterField,
  filterCount,
  type IssueFilters,
  isFiltering,
  parseFilters,
  toggleFilterValue,
  writeFilters,
} from './model';

/** The filters of a page and the ways to change them: what the bar, the toggle and (#199) the panel share. */
export type IssueFiltersState = {
  filters: IssueFilters;
  /** The fields this page honours, in the panel's order. */
  fields: readonly FilterField[];
  /** Any filter is set. */
  active: boolean;
  /** How many values are selected: the number on the Filter toggle. */
  count: number;
  setFilters: (next: IssueFilters) => void;
  /** Adds the value to its field, or removes it when it is selected already (a checkmark in the panel). */
  toggle: (field: FilterField, value: string) => void;
  /** Empties one field: the × on its chip. */
  clearField: (field: FilterField) => void;
  /** Empties every field: "Clear filters". */
  clear: () => void;
};

/**
 * The filters of the page in its address (#198, F11): `?status=todo,done&priority=urgent&label=<id>`. The address is the
 * state, so a reload, a shared link and the back button bring the same view; the view switch keeps it because the
 * list and the board are one page. A change rewrites the query with `history.replaceState`, which Next.js feeds to
 * `useSearchParams`: no server round trip, so filtering works offline and doesn't wait on the network, and no history
 * entry per click. Other parameters (`?first-run`) stay.
 *
 * `fields` is the fields the page honours (a project's list has no project filter; My issues no assignee filter);
 * keep the array constant (a module constant), it is read as a dependency.
 */
export function useIssueFilters(fields: readonly FilterField[] = FILTER_FIELDS): IssueFiltersState {
  const search = useSearchParams();
  const query = search.toString();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `query` is `search` as text; the object changes with each navigation
  const filters = useMemo(() => parseFilters(new URLSearchParams(query), fields), [query, fields]);

  const setFilters = useCallback((next: IssueFilters) => {
    // Read the address now, not the render's: two changes in one tick (a toggle and a clear) must not lose one.
    const { pathname, search: current, hash } = window.location;
    const params = writeFilters(current, next);
    const text = params.toString();
    window.history.replaceState(null, '', `${pathname}${text ? `?${text}` : ''}${hash}`);
  }, []);
  const current = useCallback(() => parseFilters(new URLSearchParams(window.location.search), fields), [fields]);

  return useMemo(
    () => ({
      filters,
      fields,
      active: isFiltering(filters),
      count: filterCount(filters),
      setFilters,
      toggle: (field, value) => setFilters(toggleFilterValue(current(), field, value)),
      clearField: (field) => setFilters(clearFilterField(current(), field)),
      clear: () => setFilters(EMPTY_FILTERS),
    }),
    [filters, fields, setFilters, current],
  );
}
