'use client';

import { type ReactNode, useEffect, useRef } from 'react';
import { type FilterChipModel, filterChips, UNASSIGNED_NAME } from '../lib/filters/chips';
import { type FilterField, filtersKey, NO_ASSIGNEE } from '../lib/filters/model';
import type { IssueFiltersState } from '../lib/filters/use-issue-filters';
import { personLabel, type Query, useQuery } from '../lib/store';
import { contentId } from './app-shell';
import { Button } from './button';
import { FilterChip } from './filter-chip';
import { priorityNames } from './priority-icon';
import { statusNames } from './status-icon';

/**
 * What a person reads for a filter value: "Todo", "Urgent", a label's name, a person's name, "Unassigned", a project's
 * name. `undefined` for a value the local copy doesn't know (a label deleted since the link was made).
 */
export function filterValueName(query: Query, field: FilterField, value: string): string | undefined {
  switch (field) {
    case 'status':
      return statusNames[value as keyof typeof statusNames];
    case 'priority':
      return priorityNames[value as keyof typeof priorityNames];
    case 'label':
      return query.row('label', value)?.name;
    case 'assignee': {
      if (value === NO_ASSIGNEE) return UNASSIGNED_NAME;
      const user = query.row('user', value);
      return user && personLabel(user);
    }
    case 'project':
      return query.row('project', value)?.name;
  }
}

/**
 * The chips of the filters that are set, with names a person reads: "Status: Todo, In Progress". Values come from the
 * local copy, so a label or person that arrives with a pull gets its name then. Equal chips keep their identity, so the
 * bar doesn't redraw for an unrelated change.
 */
export function useFilterChips({ filters, fields }: Pick<IssueFiltersState, 'filters' | 'fields'>): FilterChipModel[] {
  return useQuery(`filter-chips:${filtersKey(filters)}:${fields.join(',')}`, (query) =>
    filterChips(filters, (field, value) => filterValueName(query, field, value), fields),
  );
}

type Props = {
  state: IssueFiltersState;
  /**
   * Opens the filters panel (#199): a chip's text and "+ Filter" call it. Without it the chips can still be removed,
   * and their text and the add chip are left out.
   */
  onOpenPanel?: () => void;
  /**
   * Buttons left of "Clear filters" (F19, #129): "Save view" on a page with filters, "Update view" on a saved view
   * whose filters changed. Shown with the chips.
   */
  actions?: ReactNode;
  /**
   * Keeps the bar when no chip is left, for `actions` that still apply: a saved view whose filters were all cleared
   * still offers "Update view". Without chips the bar has the actions only.
   */
  keepWithoutChips?: boolean;
};

/**
 * The filter bar (layout.md, components.md `filter/bar`, F11): a 36 px row at the top of the content card, above the
 * first group, shown while filters are set. One chip per field, each removable (the × is the chip's own), "+ Filter"
 * and "Clear filters". The chips stay when the panel is closed. It sticks to the top and the left of the card, so the
 * board's sideways scroll and the list's scroll leave it in view.
 *
 * Removing a chip moves focus to the next chip's ×, or the one before; with none left (the bar goes) to the page.
 */
export function FilterBar({ state, onOpenPanel, actions, keepWithoutChips = false }: Props) {
  const chips = useFilterChips(state);
  const bar = useRef<HTMLUListElement>(null);
  /** The field to focus once the removed chip is gone: the neighbour of the one removed. */
  const refocus = useRef<{ field: string | null } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the chips change, which is when a removal lands
  useEffect(() => {
    const target = refocus.current;
    if (!target) return;
    refocus.current = null;
    const button = target.field
      ? bar.current?.querySelector<HTMLElement>(`[data-field="${target.field}"] button[aria-label^="Remove"]`)
      : document.getElementById(contentId);
    button?.focus();
  }, [chips]);

  const noChips = chips.length === 0;
  if (noChips && !(keepWithoutChips && actions)) return null;

  const remove = (field: FilterChipModel['field']) => {
    const index = chips.findIndex((chip) => chip.field === field);
    refocus.current = { field: (chips[index + 1] ?? chips[index - 1])?.field ?? null };
    state.clearField(field);
  };

  return (
    <div className="sticky top-0 left-0 z-10 flex h-filter-bar items-center gap-6 max-md:h-44 bg-surface-panel px-12">
      <ul ref={bar} aria-label="Filters" className="flex min-w-0 items-center gap-6 overflow-x-auto max-md:h-44">
        {chips.map((chip) => (
          <li key={chip.field} data-field={chip.field} className="flex">
            <FilterChip
              field={chip.name}
              value={chip.value}
              onClick={onOpenPanel}
              disabled={!onOpenPanel}
              onRemove={() => remove(chip.field)}
            />
          </li>
        ))}
        {onOpenPanel && (
          <li className="flex">
            <FilterChip kind="add" onClick={onOpenPanel} />
          </li>
        )}
      </ul>
      <span className="flex-1" />
      {actions}
      {!noChips && (
        <Button
          variant="text"
          size="small"
          onClick={() => {
            refocus.current = { field: null };
            state.clear();
          }}
        >
          Clear filters
        </Button>
      )}
    </div>
  );
}
