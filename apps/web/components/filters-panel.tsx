'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconCalendarOff, IconFilter2, IconRefreshOff, IconTagOff, IconUser, IconX } from '@tabler/icons-react';
import {
  ISSUE_FILTER_AGE_VALUES,
  ISSUE_FILTER_CYCLE_KEYWORDS,
  ISSUE_FILTER_DUE_VALUES,
  issuePrioritySchema,
} from '@thrustq/shared';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { announce } from '../lib/announce';
import type { CommandSource } from '../lib/command-menu/commands';
import { cx } from '../lib/cx';
import {
  AGE_NAMES,
  CYCLE_KEYWORD_NAMES,
  DUE_DATE_NAMES,
  FIELD_NAMES,
  NO_ASSIGNEE_NAME,
  NO_CYCLE_NAME,
  NO_DUE_DATE_NAME,
  NO_LABEL_NAME,
} from '../lib/filters/chips';
import {
  type FilterField,
  filterOperator,
  filterValues,
  NO_ASSIGNEE,
  NO_CYCLE,
  NO_DUE_DATE,
  NO_LABEL,
  type SectionOperator,
} from '../lib/filters/model';
import { useFilterOptions } from '../lib/filters/options';
import { useCollapsedSections } from '../lib/filters/panel-sections';
import type { IssueFiltersState } from '../lib/filters/use-issue-filters';
import { restoreLostFocus } from '../lib/focus';
import { useEscape } from '../lib/shortcuts/hooks';
import { type IssueScope, useQuery, WORKFLOW_STATUS_ORDER } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useDesktop } from '../lib/use-media-query';
import { Avatar } from './avatar';
import { Button } from './button';
import { useRegisterCommands } from './command-menu-provider';
import { filterValueName } from './filter-bar';
import { FilterSection, type FilterSectionOption } from './filter-section';
import { filtersToggleAttribute } from './filters-toggle-attribute';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { LabelDot } from './label-chip';
import { levelThree } from './overlay';
import { PriorityIcon, priorityNames } from './priority-icon';
import { SegmentedControl } from './segmented-control';
import { shellCard } from './shell-header';
import { StatusIcon, statusNames } from './status-icon';

/** The first section header of the panel, where focus goes when it opens. */
type FirstHeader = React.RefObject<HTMLButtonElement | null>;

/** Moves focus back to the Filter button, which opened the panel. */
export function focusFiltersToggle() {
  document.querySelector<HTMLElement>(`[${filtersToggleAttribute}]`)?.focus();
}

const priorityOrder = issuePrioritySchema.options;

type PanelProps = {
  /** The page's filters, shared with the toggle and the bar: picking a value changes the address at once. */
  state: IssueFiltersState;
  /** Whose issues the page shows: the Label, Assignee and Project sections list what is in it. */
  scope: IssueScope;
  /** How many issues pass the filters now: "Show N issues" on the overlay. */
  matchCount: number;
  open: boolean;
  onClose: () => void;
};

/** "Show 12 issues": the overlay's way back to the list. */
export function showIssuesLabel(count: number): string {
  return `Show ${count} ${count === 1 ? 'issue' : 'issues'}`;
}

/**
 * The sections the panel lists, with each option checked or not. Values that are selected but that this copy doesn't
 * list (a label deleted since the link was made, a project the sidebar doesn't show) are listed too, so they can be
 * unchecked. The Project section is left out unless more than one project is in scope (F11): one project's issues
 * can't be told apart by it.
 */
function useSections({ state, scope }: Pick<PanelProps, 'state' | 'scope'>) {
  const userId = useSyncIdentity()?.userId;
  const options = useFilterOptions(scope, userId);
  const { filters, fields } = state;

  const known = (field: FilterField, value: string) => {
    switch (field) {
      case 'status':
      case 'priority':
      case 'due_date':
      case 'created':
      case 'updated':
        return true;
      case 'assignee':
        return value === NO_ASSIGNEE || options.assignee.some((option) => option.value === value);
      case 'label':
        return value === NO_LABEL || options.label.some((option) => option.value === value);
      case 'cycle':
        return (
          value === NO_CYCLE ||
          (ISSUE_FILTER_CYCLE_KEYWORDS as readonly string[]).includes(value) ||
          options.cycle.some((option) => option.value === value)
        );
      case 'creator':
        return options.creator.some((option) => option.value === value);
      case 'project':
        return options.project.some((option) => option.value === value);
    }
  };
  const missing = fields.flatMap((field) =>
    filterValues(filters, field)
      .filter((value) => !known(field, value))
      .map((value) => ({ field, value })),
  );
  const missingNames = useQuery(`filter-missing:${missing.map((m) => `${m.field}:${m.value}`).join(',')}`, (query) =>
    missing.map(({ field, value }) => filterValueName(query, field, value) ?? 'Unknown'),
  );
  const extras = (field: FilterField): FilterSectionOption[] =>
    missing.flatMap((item, index) =>
      item.field === field
        ? [{ value: item.value, label: missingNames[index] ?? 'Unknown', checked: true } as FilterSectionOption]
        : [],
    );
  const checked = (field: FilterField, value: string) => filterValues(filters, field).includes(value);

  const build = (field: FilterField): FilterSectionOption[] => {
    switch (field) {
      case 'status':
        return WORKFLOW_STATUS_ORDER.map((status) => ({
          value: status,
          label: statusNames[status],
          leading: <StatusIcon status={status} />,
          checked: checked('status', status),
        }));
      case 'priority':
        return priorityOrder.map((priority) => ({
          value: priority,
          label: priorityNames[priority],
          leading: <PriorityIcon priority={priority} />,
          checked: checked('priority', priority),
        }));
      case 'label':
        return [
          {
            value: NO_LABEL,
            label: NO_LABEL_NAME,
            leading: <Icon as={IconTagOff} />,
            checked: checked('label', NO_LABEL),
          },
          ...options.label.map((label) => ({
            value: label.value,
            label: label.name,
            leading: <LabelDot color={label.color} />,
            checked: checked('label', label.value),
          })),
          ...extras('label'),
        ];
      case 'assignee':
        return [
          {
            value: NO_ASSIGNEE,
            label: NO_ASSIGNEE_NAME,
            leading: <Icon as={IconUser} />,
            checked: checked('assignee', NO_ASSIGNEE),
          },
          ...options.assignee.map((person) => ({
            value: person.value,
            label: person.name,
            leading: <Avatar name={person.name} userId={person.value} size={16} />,
            checked: checked('assignee', person.value),
          })),
          ...extras('assignee'),
        ];
      case 'creator':
        return [
          ...options.creator.map((person) => ({
            value: person.value,
            label: person.name,
            leading: <Avatar name={person.name} userId={person.value} size={16} />,
            checked: checked('creator', person.value),
          })),
          ...extras('creator'),
        ];
      case 'project':
        return [
          ...options.project.map((project) => ({
            value: project.value,
            label: project.name,
            checked: checked('project', project.value),
          })),
          ...extras('project'),
        ];
      case 'cycle':
        return [
          {
            value: NO_CYCLE,
            label: NO_CYCLE_NAME,
            leading: <Icon as={IconRefreshOff} />,
            checked: checked('cycle', NO_CYCLE),
          },
          ...ISSUE_FILTER_CYCLE_KEYWORDS.map((keyword) => ({
            value: keyword,
            label: CYCLE_KEYWORD_NAMES[keyword],
            checked: checked('cycle', keyword),
          })),
          ...options.cycle.map((cycle) => ({
            value: cycle.value,
            label: cycle.name,
            checked: checked('cycle', cycle.value),
          })),
          ...extras('cycle'),
        ];
      case 'due_date':
        return [
          {
            value: NO_DUE_DATE,
            label: NO_DUE_DATE_NAME,
            leading: <Icon as={IconCalendarOff} />,
            checked: checked('due_date', NO_DUE_DATE),
          },
          ...ISSUE_FILTER_DUE_VALUES.map((value) => ({
            value,
            label: DUE_DATE_NAMES[value],
            checked: checked('due_date', value),
          })),
        ];
      case 'created':
      case 'updated':
        return ISSUE_FILTER_AGE_VALUES.map((value) => ({
          value,
          label: AGE_NAMES[value],
          checked: checked(field, value),
        }));
    }
  };

  return fields
    .filter((field) => field !== 'project' || options.project.length > 1)
    .map((field) => ({ field, options: build(field) }));
}

/**
 * "No label", "No cycle" and "No due date" stand alone, so checking one unchecks the others and the other way round: say
 * so, because the checkboxes that change are not the one the person acted on. Created and updated take one window, so
 * checking a window moves the check from the one before.
 */
const EXCLUSIVE_NONE: Partial<Record<FilterField, { value: string; name: string; others: string }>> = {
  label: { value: NO_LABEL, name: NO_LABEL_NAME, others: 'labels' },
  cycle: { value: NO_CYCLE, name: NO_CYCLE_NAME, others: 'cycles' },
  due_date: { value: NO_DUE_DATE, name: NO_DUE_DATE_NAME, others: 'dates' },
};

function announceExclusive(field: FilterField, current: readonly string[], value: string) {
  if (current.includes(value)) return;
  if (field === 'created' || field === 'updated') {
    const was = current[0];
    if (was !== undefined) {
      const name = (windowValue: string) => AGE_NAMES[windowValue as keyof typeof AGE_NAMES];
      announce(`${name(value)} selected, ${name(was)} cleared`);
    }
    return;
  }
  const none = EXCLUSIVE_NONE[field];
  if (!none) return;
  if (value === none.value && current.length > 0) announce(`${none.name} selected, ${none.others} cleared`);
  else if (value !== none.value && current.includes(none.value)) announce(`${none.name} cleared`);
}

const MATCHES = [
  { value: 'all', label: 'Match all' },
  { value: 'any', label: 'Match any' },
] as const;

/** The header, the sections and (on the overlay) the way back: the inside of the card and of the overlay. */
function PanelContent({
  state,
  scope,
  matchCount,
  overlay,
  onClose,
  firstHeader,
}: Pick<PanelProps, 'state' | 'scope' | 'matchCount' | 'onClose'> & {
  overlay: boolean;
  firstHeader: FirstHeader;
}) {
  const sections = useSections({ state, scope });
  const collapsed = useCollapsedSections();
  // A section with no value checked has no condition to say "is not", so the switch keeps it here until a value is.
  const [chosen, setChosen] = useState<Partial<Record<FilterField, SectionOperator>>>({});
  const operatorOf = (field: FilterField): SectionOperator =>
    filterOperator(state.filters, field) ?? chosen[field] ?? 'is';
  return (
    <>
      <div className="flex h-36 shrink-0 items-center gap-8 pr-2 pl-8 max-md:h-48">
        <h2 className="m-0 min-w-0 flex-1 truncate text-header-title text-text-primary">Filters</h2>
        {state.active && (
          <Button
            variant="text"
            size="small"
            onClick={() => {
              state.clear();
              setChosen({});
              // The button goes with the last filter; keep focus in the panel instead of dropping it on the page.
              firstHeader.current?.focus();
            }}
          >
            Clear filters
          </Button>
        )}
        {overlay && <IconButton icon={IconX} label="Close filters" onClick={onClose} className="max-md:size-44" />}
      </div>
      <div className="flex shrink-0 items-center gap-8 pr-8 pl-8 pb-4">
        <SegmentedControl
          label="Match"
          options={MATCHES}
          value={state.filters.match}
          onValueChange={state.setMatch}
          className="w-full"
        />
      </div>
      {/* `relative`: the radios are `sr-only`, absolute, and would stretch the document from outside this box. */}
      <div className="relative flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        {sections.map(({ field, options }, index) => (
          <FilterSection
            key={field}
            headerRef={index === 0 ? firstHeader : undefined}
            name={FIELD_NAMES[field]}
            count={filterValues(state.filters, field).length}
            collapsed={collapsed.isCollapsed(field)}
            onToggleCollapsed={() => collapsed.toggle(field)}
            options={options}
            operator={operatorOf(field)}
            onOperatorChange={(operator) => {
              setChosen((was) => ({ ...was, [field]: operator }));
              state.setOperator(field, operator);
            }}
            onToggle={(value) => {
              announceExclusive(field, filterValues(state.filters, field), value);
              setChosen((was) => ({ ...was, [field]: operatorOf(field) }));
              state.toggle(field, value, operatorOf(field));
            }}
          />
        ))}
      </div>
      {overlay && (
        <div className="shrink-0 border-border-default border-t p-8">
          <Button variant="primary" className="w-full max-md:h-44" onClick={onClose}>
            {showIssuesLabel(matchCount)}
          </Button>
        </div>
      )}
    </>
  );
}

/** From 1024 px: the 240 px card beside the main column, same height, 8 px gap. Slides in; opacity only with reduced motion. */
function PanelCard({ firstHeader, ...props }: Omit<PanelProps, 'open'> & { firstHeader: FirstHeader }) {
  // The card only exists while open, so this runs as it opens: keyboard users land in it, not after the whole list.
  useEffect(() => firstHeader.current?.focus(), [firstHeader]);
  useEscape(
    () => {
      props.onClose();
      focusFiltersToggle();
    },
    { level: 'layer' },
  );
  return (
    <aside
      aria-label="Filters"
      className={cx(
        shellCard,
        'flex w-240 shrink-0 flex-col overflow-hidden p-4 transition-[translate,opacity] duration-(--motion-sidebar) ease-(--motion-sidebar-easing) starting:translate-x-24 starting:opacity-0',
      )}
    >
      <PanelContent {...props} overlay={false} firstHeader={firstHeader} />
    </aside>
  );
}

/**
 * Below 1024 px: an overlay from the right on the scrim, 300 px (768–1023) or the 320 px drawer (phones), 8 px from the
 * edges, `radius/12`, level 3, with close and "Show N issues" (layout.md, filters panel). A modal dialog: focus moves
 * in and is trapped, `Esc` or a click on the scrim closes it, and focus returns to what opened it.
 */
function PanelOverlay({ open, firstHeader, ...props }: PanelProps & { firstHeader: FirstHeader }) {
  // It gives focus back to what opened it. A chip whose filter was unchecked in here is gone: the Filter button then.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) restoreLostFocus(focusFiltersToggle);
    wasOpen.current = open;
  }, [open]);
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && props.onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-overlay-scrim transition-opacity duration-(--motion-sidebar) ease-(--motion-scrim-easing) data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup
          aria-modal="true"
          aria-label="Filters"
          initialFocus={firstHeader}
          className={cx(
            levelThree,
            'fixed top-8 right-8 bottom-8 z-50 flex w-300 flex-col overflow-hidden rounded-12 p-4 max-md:w-320 max-md:max-w-[calc(100%-16px)]',
            'transition-[translate,opacity] duration-(--motion-sidebar) ease-(--motion-sidebar-easing)',
            'data-ending-style:translate-x-full data-ending-style:opacity-0 data-starting-style:translate-x-full data-starting-style:opacity-0',
          )}
        >
          <PanelContent {...props} overlay firstHeader={firstHeader} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * "Filter…" in `⌘K` (#447): listed while a page with a list or a board is up, because the panel is mounted then. It
 * opens the panel once the menu is gone and has returned focus, so it doesn't take focus back from the panel, and
 * moves focus into a panel that was open already.
 */
function useFilterCommand(onOpen: () => void, firstHeader: FirstHeader) {
  const source = useMemo<CommandSource>(
    () => ({
      id: 'filters',
      commands: [
        {
          id: 'filters:open',
          title: 'Filter…',
          group: 'actions',
          icon: IconFilter2,
          run: (menu) => {
            // The menu's dialog returns focus after `afterClose`, so wait a frame or it takes focus back from the panel.
            menu.afterClose(() =>
              requestAnimationFrame(() => {
                onOpen();
                firstHeader.current?.focus();
              }),
            );
            menu.close();
          },
        },
      ],
    }),
    [onOpen, firstHeader],
  );
  useRegisterCommands(source);
}

/**
 * The filters panel (F11, layout.md "Filters panel", components.md #24): collapsible sections, Status, Priority, Label,
 * Assignee, Creator, Project, Cycle, Due date, Created and Updated (a page lists the ones that make sense for it), where
 * picking a value applies at once and updates its chip. A card beside the main column
 * from 1024 px, an overlay below. Which sections are collapsed is remembered in this browser. `onOpen` is what the
 * command menu's "Filter…" calls.
 */
export function FiltersPanel({ onOpen, ...props }: PanelProps & { onOpen: () => void }) {
  const desktop = useDesktop();
  const firstHeader = useRef<HTMLButtonElement>(null);
  useFilterCommand(onOpen, firstHeader);
  if (!desktop) return <PanelOverlay {...props} firstHeader={firstHeader} />;
  return props.open ? <PanelCard {...props} firstHeader={firstHeader} /> : null;
}

/**
 * The main column with the panel beside it (layout.md): the page's header and content card stay one column that shrinks
 * as the card opens. The panel is part of the layout, not of the page content.
 */
export function FiltersLayout({ children, panel }: { children: ReactNode; panel: ReactNode }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 md:gap-8">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col md:gap-8">{children}</div>
      {panel}
    </div>
  );
}
