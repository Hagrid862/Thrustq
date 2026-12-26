'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconFilter2, IconFilterPlus, IconX } from '@tabler/icons-react';
import dynamic from 'next/dynamic';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { announce } from '../lib/announce';
import type { CommandSource } from '../lib/command-menu/commands';
import { cx } from '../lib/cx';
import {
  AGE_NAMES,
  FIELD_NAMES,
  NO_CYCLE_NAME,
  NO_DUE_DATE_NAME,
  NO_ESTIMATE_NAME,
  NO_LABEL_NAME,
  NO_MILESTONE_NAME,
  NO_PARENT_NAME,
  NO_RELATION_NAME,
  NO_SLA_NAME,
  NOT_COMPLETED_NAME,
  rangeName,
} from '../lib/filters/chips';
import {
  type FilterField,
  filterOperator,
  filterRange,
  filterValues,
  isDateField,
  isSingleChoice,
  NO_CYCLE,
  NO_DUE_DATE,
  NO_LABEL,
  NO_MILESTONE,
  NO_PARENT,
  NO_RELATION,
  type SectionOperator,
} from '../lib/filters/model';
import type { FilterScope } from '../lib/filters/options';
import { useCollapsedSections } from '../lib/filters/panel-sections';
import { useFieldOptions } from '../lib/filters/section-options';
import type { IssueFiltersState } from '../lib/filters/use-issue-filters';
import { restoreLostFocus } from '../lib/focus';
import { FindInViewProvider } from '../lib/list/find-in-view';
import { useEscape } from '../lib/shortcuts/hooks';
import { useDesktop } from '../lib/use-media-query';
import { Button } from './button';
import { useRegisterCommands } from './command-menu-provider';
import { ContentFilterField } from './content-filter-field';
import { DateRangeFields } from './date-range-fields';
import { FilterSection } from './filter-section';
import { filtersToggleAttribute } from './filters-toggle-attribute';
import { FindBar } from './find-bar';
import { IconButton } from './icon-button';
import { levelThree } from './overlay';
import { SegmentedControl } from './segmented-control';
import { SheetClose, SheetHeader } from './sheet-header';
import { shellCard } from './shell-header';

/** The groups dialog (#706), loaded when it is first opened: it is not part of a list page's first load. */
const FilterGroupsDialog = dynamic(() => import('./filter-groups-dialog').then((module) => module.FilterGroupsDialog), {
  ssr: false,
});

/** The first section header of the panel, where focus goes when it opens. */
type FirstHeader = React.RefObject<HTMLButtonElement | null>;

/** Moves focus back to the Filter button, which opened the panel. */
export function focusFiltersToggle() {
  document.querySelector<HTMLElement>(`[${filtersToggleAttribute}]`)?.focus();
}

type PanelProps = {
  /** The page's filters, shared with the toggle and the bar: picking a value changes the address at once. */
  state: IssueFiltersState;
  /** Whose issues the page shows: the Label, Assignee and Project sections list what is in it. */
  scope: FilterScope;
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
 * The sections the panel lists, with each option checked or not. A section with nothing to tell issues apart by is left
 * out (`isOffered`): the Project section unless more than one project is in scope (F11), and so on.
 */
function useSections({ state, scope }: Pick<PanelProps, 'state' | 'scope'>) {
  const { filters, fields } = state;
  const selected = fields.flatMap((field) => filterValues(filters, field).map((value) => ({ field, value })));
  const { optionsOf, isOffered } = useFieldOptions(scope, selected);
  return fields.filter(isOffered).map((field) => {
    const checked = filterValues(filters, field);
    return {
      field,
      options: optionsOf(field).map((option) => ({ ...option, checked: checked.includes(option.value) })),
    };
  });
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
  milestone: { value: NO_MILESTONE, name: NO_MILESTONE_NAME, others: 'milestones' },
  parent: { value: NO_PARENT, name: NO_PARENT_NAME, others: 'parent issues' },
  relation: { value: NO_RELATION, name: NO_RELATION_NAME, others: 'relations' },
  estimate: { value: 'none', name: NO_ESTIMATE_NAME, others: 'estimates' },
  completed: { value: 'none', name: NOT_COMPLETED_NAME, others: 'dates' },
  sla: { value: 'none', name: NO_SLA_NAME, others: 'SLA states' },
};

function announceExclusive(field: FilterField, current: readonly string[], value: string) {
  if (current.includes(value)) return;
  if (isSingleChoice(field)) {
    const was = current[0];
    if (was !== undefined) {
      const name = (windowValue: string) => rangeName(windowValue) ?? AGE_NAMES[windowValue as keyof typeof AGE_NAMES];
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
  const [groupsOpen, setGroupsOpen] = useState(false);
  // Kept once opened, so it closes with its motion and gives focus back.
  const [groupsUsed, setGroupsUsed] = useState(false);
  const groupCount = state.filters.groups?.length ?? 0;
  const clear = state.active && (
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
  );
  return (
    <>
      {overlay ? (
        // The header of a sheet, as menus and pickers have it on a phone.
        <SheetHeader title="Filters">
          {clear}
          <SheetClose label="Close filters" onClick={onClose} />
        </SheetHeader>
      ) : (
        // Its title sits on the line of the page header's beside it.
        <div className="flex h-40 shrink-0 items-center gap-8 pr-4 pl-8">
          <h2 className="m-0 min-w-0 flex-1 truncate text-header-title text-text-primary">Filters</h2>
          {clear}
          <IconButton
            icon={IconX}
            label="Close filters"
            onClick={() => {
              onClose();
              // The overlay's dialog gives focus back itself; the card goes with its button.
              focusFiltersToggle();
            }}
          />
        </div>
      )}
      <div className="-mx-4 flex shrink-0 items-center gap-8 border-b border-border-default px-12 pt-4 pb-8">
        <SegmentedControl
          label="Match"
          options={MATCHES}
          value={state.filters.match}
          onValueChange={state.setMatch}
          className="w-full *:flex-1"
        />
      </div>
      {/* `relative`: the radios are `sr-only`, absolute, and would stretch the document from outside this box. */}
      <div className="relative -mx-4 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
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
            footer={
              isDateField(field) ? (
                <DateRangeFields
                  name={FIELD_NAMES[field]}
                  direction={field === 'due_date' ? 'future' : 'past'}
                  value={filterRange(state.filters, field)}
                  onChange={(range) => state.setRange(field, range, operatorOf(field))}
                />
              ) : field === 'content' ? (
                <ContentFilterField
                  onAdd={(text) => {
                    if (filterValues(state.filters, field).includes(text)) return;
                    setChosen((was) => ({ ...was, [field]: operatorOf(field) }));
                    state.toggle(field, text, operatorOf(field));
                  }}
                />
              ) : undefined
            }
          />
        ))}
        <Button
          variant="text"
          icon={IconFilterPlus}
          className="shrink-0 justify-start max-md:h-44"
          onClick={() => {
            setGroupsUsed(true);
            setGroupsOpen(true);
          }}
        >
          {groupCount > 0 ? `Edit filter groups (${groupCount})` : 'Add filter group'}
        </Button>
      </div>
      {groupsUsed && <FilterGroupsDialog state={state} scope={scope} open={groupsOpen} onOpenChange={setGroupsOpen} />}
      {overlay && (
        <div className="-mx-4 shrink-0 px-12 py-8">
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
export function FiltersLayout({
  children,
  panel,
  find = true,
}: {
  children: ReactNode;
  panel: ReactNode;
  /** A list or a board can be narrowed with "Find in view" (#706). The search page has its own field. */
  find?: boolean;
}) {
  const column = (
    <div className="group/find relative flex min-h-0 min-w-0 flex-1 flex-col md:gap-8">
      {children}
      {find && <FindBar />}
    </div>
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 md:gap-8">
      {find ? <FindInViewProvider>{column}</FindInViewProvider> : column}
      {panel}
    </div>
  );
}
