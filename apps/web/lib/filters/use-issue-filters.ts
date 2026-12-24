'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import {
  clearFilterField,
  type DateFilterField,
  EMPTY_FILTERS,
  FILTER_FIELDS,
  FILTER_PARAMS,
  type FilterField,
  filterCount,
  type IssueFilterGroup,
  type IssueFilters,
  isFiltering,
  parseFilters,
  type SectionOperator,
  sameFilters,
  setFilterGroups,
  setFilterMatch,
  setFilterOperator,
  setFilterRange,
  toggleFilterValue,
  writeFilters,
} from './model';

/**
 * The address parameter that marks the filters of a saved view as the person's own edit (F19): without it a saved view
 * shows its stored filters, with it the address's. It is what lets a view whose filters were all cleared stay cleared.
 */
export const EDITED_PARAM = 'edited';

export type IssueFiltersOptions = {
  /**
   * The filters of a saved view. The page shows them until the person changes one; a change that comes back to them
   * leaves the address plain again. Keep the object constant (a memo), it is read as a dependency.
   */
  defaults?: IssueFilters;
};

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
  /**
   * Adds the value to its field, or removes it when it is selected already (a checkmark in the panel). `operator` is
   * what a new condition of the field is, "is" unless the panel's "is not" is on; an existing condition keeps its own.
   */
  toggle: (field: FilterField, value: string, operator?: SectionOperator) => void;
  /** Turns a field's section to "is" or "is not", keeping its values. Nothing to turn while it has none. */
  setOperator: (field: FilterField, operator: SectionOperator) => void;
  /** "Match all" or "Match any": whether every condition has to hold or one is enough. */
  setMatch: (match: 'all' | 'any') => void;
  /** Empties one field: the × on its chip. */
  clearField: (field: FilterField) => void;
  /** Sets or takes out the custom range of a date field (#706). */
  setRange: (
    field: DateFilterField,
    range: { from: string | null; to: string | null } | undefined,
    operator?: SectionOperator,
  ) => void;
  /** Replaces the groups, as the groups dialog leaves them. */
  setGroups: (groups: readonly IssueFilterGroup[]) => void;
  /** Takes one group out: the × on its chip. */
  removeGroup: (index: number) => void;
  /** Empties every field: "Clear filters". */
  clear: () => void;
};

/**
 * Takes a saved view's own parameters out of the address: the filters, the edited mark and the layout. After "Update
 * view" the view's stored values are what the person sees, so the address goes back to the plain one.
 */
export function resetViewAddress(): void {
  const { pathname, search, hash } = window.location;
  const params = new URLSearchParams(search);
  for (const name of [...FILTER_PARAMS, EDITED_PARAM, 'layout']) params.delete(name);
  const text = params.toString();
  window.history.replaceState(null, '', `${pathname}${text ? `?${text}` : ''}${hash}`);
}

function readFilters(params: URLSearchParams, fields: readonly FilterField[], defaults?: IssueFilters): IssueFilters {
  if (defaults && !params.has(EDITED_PARAM)) return defaults;
  return parseFilters(params, fields);
}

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
export function useIssueFilters(
  fields: readonly FilterField[] = FILTER_FIELDS,
  { defaults }: IssueFiltersOptions = {},
): IssueFiltersState {
  const search = useSearchParams();
  const query = search.toString();
  // `query` is `search` as text: the object itself is new with each navigation.
  const filters = useMemo(() => readFilters(new URLSearchParams(query), fields, defaults), [query, fields, defaults]);

  const setFilters = useCallback(
    (next: IssueFilters) => {
      // Read the address now, not the render's: two changes in one tick (a toggle and a clear) must not lose one.
      const { pathname, search: current, hash } = window.location;
      const params = writeFilters(current, next);
      if (defaults) {
        // A saved view: the address carries the filters only while they differ from the view's.
        params.delete(EDITED_PARAM);
        // `match` is compared too: it makes no difference with one condition, but the switch must stay where it was put.
        if (sameFilters(next, defaults) && next.match === defaults.match) {
          for (const name of FILTER_PARAMS) params.delete(name);
        } else {
          params.set(EDITED_PARAM, '1');
        }
      }
      const text = params.toString();
      window.history.replaceState(null, '', `${pathname}${text ? `?${text}` : ''}${hash}`);
    },
    [defaults],
  );
  const current = useCallback(
    () => readFilters(new URLSearchParams(window.location.search), fields, defaults),
    [fields, defaults],
  );

  return useMemo(
    () => ({
      filters,
      fields,
      active: isFiltering(filters),
      count: filterCount(filters),
      setFilters,
      toggle: (field, value, operator) => setFilters(toggleFilterValue(current(), field, value, operator)),
      setOperator: (field, operator) => setFilters(setFilterOperator(current(), field, operator)),
      setMatch: (match) => setFilters(setFilterMatch(current(), match)),
      clearField: (field) => setFilters(clearFilterField(current(), field)),
      setRange: (field, range, operator) => setFilters(setFilterRange(current(), field, range, operator)),
      setGroups: (groups) => setFilters(setFilterGroups(current(), groups)),
      removeGroup: (index) => {
        const next = current();
        setFilters(
          setFilterGroups(
            next,
            (next.groups ?? []).filter((_, at) => at !== index),
          ),
        );
      },
      clear: () => setFilters(EMPTY_FILTERS),
    }),
    [filters, fields, setFilters, current],
  );
}
