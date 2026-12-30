'use client';

import { Presence } from '@lurtia/lurt';
import { cycleLabel, type EstimateScale } from '@thrustq/shared';
import { type ReactNode, useEffect, useRef } from 'react';
import { cx } from '../lib/cx';
import {
  AGE_NAMES,
  CYCLE_KEYWORD_NAMES,
  DUE_DATE_NAMES,
  type FilterChipModel,
  filterChips,
  NO_ASSIGNEE_NAME,
  RELATION_NAMES,
  rangeName,
  SLA_STATE_NAMES,
  SUBSCRIBER_ME_NAME,
} from '../lib/filters/chips';
import { type FilterField, filtersKey, NO_ASSIGNEE } from '../lib/filters/model';
import { type FilterScope, selectScopeEstimateScales } from '../lib/filters/options';
import { useChipOverflow } from '../lib/filters/use-chip-overflow';
import type { IssueFiltersState } from '../lib/filters/use-issue-filters';
import { sharedEstimateName } from '../lib/issue/estimate';
import { issueKey } from '../lib/issue/issue-key';
import { personLabel, type Query, useQuery } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useEverPresent } from '../lib/use-ever-present';
import { contentId } from './app-shell';
import { Appear } from './appear';
import { Button } from './button';
import { FilterChip } from './filter-chip';
import { priorityNames } from './priority-icon';
import { statusNames } from './status-icon';

/**
 * What a person reads for a filter value: "Todo", "Urgent", a label's name, a person's name, "Unassigned", a project's
 * name, "Overdue", "Last 7 days", a cycle's name or "Current". `undefined` for a value the local copy doesn't know (a label deleted since the link was made).
 */
export function filterValueName(
  query: Query,
  field: FilterField,
  value: string,
  /** The estimate scales of the page's teams. */
  scales: readonly EstimateScale[] = [],
): string | undefined {
  switch (field) {
    case 'status':
      return statusNames[value as keyof typeof statusNames];
    case 'priority':
      return priorityNames[value as keyof typeof priorityNames];
    case 'label':
      return query.row('label', value)?.name;
    case 'assignee': {
      if (value === NO_ASSIGNEE) return NO_ASSIGNEE_NAME;
      const user = query.row('user', value);
      return user && personLabel(user);
    }
    case 'creator': {
      const user = query.row('user', value);
      return user && personLabel(user);
    }
    case 'project':
      return query.row('project', value)?.name;
    case 'cycle': {
      if (value in CYCLE_KEYWORD_NAMES) return CYCLE_KEYWORD_NAMES[value as keyof typeof CYCLE_KEYWORD_NAMES];
      const cycle = query.row('cycle', value);
      return cycle && cycleLabel(cycle);
    }
    case 'due_date':
      return rangeName(value) ?? DUE_DATE_NAMES[value as keyof typeof DUE_DATE_NAMES];
    case 'created':
    case 'updated':
    case 'completed':
      return rangeName(value) ?? AGE_NAMES[value as keyof typeof AGE_NAMES];
    case 'team_status':
      return query.row('team_status', value)?.name;
    case 'estimate':
      return sharedEstimateName(scales, Number(value));
    case 'subscriber':
      return SUBSCRIBER_ME_NAME;
    case 'content':
      return value;
    case 'team':
      return query.row('team', value)?.name;
    case 'milestone':
      return query.row('milestone', value)?.name;
    case 'parent': {
      const parent = query.row('issue', value);
      const project = parent && query.row('project', parent.project_id);
      return parent && project ? `${issueKey(project.prefix, parent)} ${parent.title}` : undefined;
    }
    case 'relation':
      return RELATION_NAMES[value as keyof typeof RELATION_NAMES];
    case 'sla':
      return SLA_STATE_NAMES[value as keyof typeof SLA_STATE_NAMES];
  }
}

/**
 * The chips of the filters that are set, with names a person reads: "Status: Todo, In Progress". Values come from the
 * local copy, so a label or person that arrives with a pull gets its name then. Equal chips keep their identity, so the
 * bar doesn't redraw for an unrelated change.
 */
export function useFilterChips(
  { filters, fields }: Pick<IssueFiltersState, 'filters' | 'fields'>,
  scope: FilterScope = EVERYTHING,
): FilterChipModel[] {
  const userId = useSyncIdentity()?.userId;
  const key = `filter-chips:${filtersKey(filters)}:${fields.join(',')}:${JSON.stringify(scope)}:${userId}`;
  return useQuery(key, (query) => {
    const scales = selectScopeEstimateScales(query, scope, userId);
    return filterChips(filters, (field, value) => filterValueName(query, field, value, scales), fields);
  });
}

const EVERYTHING = { everything: true } as const;

type Props = {
  state: IssueFiltersState;
  /** Whose issues the page lists, for names that depend on their teams; every issue the person sees without it. */
  scope?: FilterScope;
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
 * The filter bar (layout.md, components.md `filter/bar`, F11): a 44 px row at the top of the content card, above the
 * first group, shown while filters are set. One chip per field, each removable (the × is the chip's own), "+ Filter"
 * and "Clear filters". The chips stay when the panel is closed. It sticks to the top and the left of the card, so the
 * board's sideways scroll and the list's scroll leave it in view.
 *
 * The chips take one line. When they don't fit, the last ones are left out of view (and out of the tab order and the
 * accessibility tree) and a "+n" chip says how many; it opens the panel, which lists everything that is set (#422).
 * Without a panel to open (`onOpenPanel`) nothing is hidden: the chips scroll sideways instead.
 *
 * Removing a chip moves focus to the next chip's ×, or the one before; with none left but "+n" to it; with none left
 * (the bar goes) to the page.
 */
export function FilterBar({ state, scope, onOpenPanel, actions, keepWithoutChips = false }: Props) {
  const chips = useFilterChips(state, scope);
  const bar = useRef<HTMLUListElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const measured = useChipOverflow(bar, [chips, onOpenPanel === undefined]);
  // Nothing is hidden when there is no panel for "+n" to open.
  const hidden = onOpenPanel ? Math.min(measured, chips.length) : 0;
  const shown = chips.length - hidden;
  /** What to focus once the removed chip is gone: a chip's ×, the "+n" chip, or (no field) the page. */
  const refocus = useRef<{ field: string | null; overflow?: boolean } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the chips change, which is when a removal lands
  useEffect(() => {
    const target = refocus.current;
    if (!target) return;
    refocus.current = null;
    const button = target.field
      ? bar.current?.querySelector<HTMLElement>(`[data-field="${target.field}"] button[aria-label^="Remove"]`)
      : target.overflow
        ? more.current
        : document.getElementById(contentId);
    button?.focus();
  }, [chips]);

  const noChips = chips.length === 0;
  const drawn = !noChips || Boolean(keepWithoutChips && actions);
  // Each chip comes and goes on its own; a bar that was not on screen folds in with its chips already there.
  const entries = useEverPresent(chips, (chip) => chip.field, drawn);

  const remove = (field: FilterChipModel['field']) => {
    const group = field.startsWith('group:') ? Number(field.slice('group:'.length)) : undefined;
    const index = chips.findIndex((chip) => chip.field === field);
    // A neighbour that is out of view can't take focus: the one before, then "+n".
    const next = index + 1 < shown ? chips[index + 1] : undefined;
    const neighbour = next ?? chips[index - 1];
    // Groups are named by their place: the ones after a removed group move up by one.
    const landed = (other: FilterChipModel['field']) => {
      const at = other.startsWith('group:') ? Number(other.slice('group:'.length)) : undefined;
      return group !== undefined && at !== undefined && at > group ? `group:${at - 1}` : other;
    };
    refocus.current = neighbour
      ? { field: landed(neighbour.field) }
      : hidden > 0 && chips.length > 1
        ? { field: null, overflow: true }
        : { field: null };
    if (group === undefined) state.clearField(field as FilterField);
    else state.removeGroup(group);
  };

  return (
    <Appear>
      {drawn && (
        // Above the rows' own controls (`z-10`), below what floats. Where the bar leads the card, the rows scrolled
        // past it are covered in the card's padding too.
        <div
          className={cx(
            'sticky top-0 left-0 z-20 motion-reflow [--reflow-slide:0px]',
            'first:before:absolute first:before:inset-x-0 first:before:bottom-full first:before:h-2 first:before:bg-surface-panel',
          )}
        >
          {/* A box of its own to fold: the least height of a phone's bar would open and close in one step. */}
          <div>
            <div
              className={cx(
                // No padding at the sides: the chips line up with the group headers under them.
                'flex h-filter-bar items-center gap-1.5 bg-surface-panel',
                // Below `md` the buttons take a line of their own when they would leave the chips less than 160 px.
                'max-md:h-auto max-md:min-h-11 max-md:flex-wrap',
                // Without chips the bar holds only "Update view", which a phone doesn't have.
                noChips && 'max-md:pointer-coarse:hidden',
              )}
            >
              <div className="flex min-w-0 items-center gap-1.5 max-md:grow max-md:basis-40">
                <ul
                  ref={bar}
                  aria-label="Filters"
                  className={cx(
                    // The list clips, and a chip's focus ring is drawn 4 px outside it: the box is that much larger than the
                    // chips on every side, and the negative margin keeps them where they were.
                    'flex min-w-0 items-center gap-1.5 -mx-1 px-1',
                    // One line, the rest wrapped out of sight and counted; or all in one line that scrolls.
                    // On phones the 44 px box is as high as the bar: the first line sits where the chips were, 8 px down.
                    onOpenPanel
                      ? 'flex-wrap overflow-hidden md:-my-1 md:h-9 md:py-1 max-md:h-11 max-md:content-start max-md:pt-2'
                      : 'overflow-x-auto md:-my-1 md:py-1 max-md:h-11',
                  )}
                >
                  {entries.map(({ key, item: chip, present, added }) => {
                    const out = present && chips.indexOf(chip) >= shown;
                    return (
                      <Presence key={key} present={present} appear={added}>
                        <li
                          data-field={chip.field}
                          // Out of view, so out of the tab order and the screen reader's list too.
                          {...(out ? { inert: true, 'aria-hidden': true } : {})}
                          // A chip wider than the whole line is cut short; in the scrolling line each keeps its width.
                          className={cx(
                            'motion-item [--collapse-gap:--spacing(1.5)]',
                            onOpenPanel ? 'max-w-full min-w-0' : 'shrink-0',
                            // Faded, not only hidden: it comes back into view as the chips before it close.
                            out && 'invisible opacity-0',
                          )}
                        >
                          <span className="flex">
                            <FilterChip
                              field={chip.name}
                              operator={chip.operator}
                              value={chip.value}
                              onClick={onOpenPanel}
                              disabled={!onOpenPanel}
                              onRemove={() => remove(chip.field)}
                            />
                          </span>
                        </li>
                      </Presence>
                    );
                  })}
                </ul>
                <Appear>
                  {hidden > 0 && (
                    <span className="shrink-0 motion-item [--collapse-gap:--spacing(1.5)]">
                      <span className="flex">
                        <FilterChip ref={more} kind="overflow" count={hidden} onClick={onOpenPanel} />
                      </span>
                    </span>
                  )}
                </Appear>
                {/* Below `md` the header's Filter button is enough, and the chips need the room. */}
                {onOpenPanel && <FilterChip kind="add" className="max-md:hidden" onClick={onOpenPanel} />}
              </div>
              <span className="flex-1 max-md:hidden" />
              <div className="flex shrink-0 items-center gap-1.5 max-md:ml-auto max-md:h-11">
                {/* No "Save view" on a phone (layout.md): a touch screen below `md`, not a zoomed desktop window. */}
                {actions && <span className="contents max-md:pointer-coarse:hidden">{actions}</span>}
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
            </div>
          </div>
        </div>
      )}
    </Appear>
  );
}
