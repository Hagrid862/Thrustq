'use client';

import { IconUser } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { Fragment, type ReactNode } from 'react';
import { dueLabel } from '../lib/board/format-due';
import { cx } from '../lib/cx';
import { isOverdue } from '../lib/issue/due-date';
import { estimateName } from '../lib/issue/estimate';
import { useEstimateScale } from '../lib/issue/use-estimate-scale';
import type { RowPicker } from '../lib/list/use-row-shortcuts';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useAriaKeyShortcuts } from '../lib/shortcuts/hooks';
import { useIssueStatus } from '../lib/status/use-statuses';
import { personLabel, useIssueLabels, useUser } from '../lib/store';
import { AssigneePicker } from './assignee-picker';
import { Avatar } from './avatar';
import {
  BulkAssigneePicker,
  BulkDueDatePicker,
  BulkEstimatePicker,
  BulkLabelsPicker,
  BulkPriorityPicker,
  BulkStatusPicker,
} from './bulk-pickers';
import { DueDatePicker, useToday } from './due-date-picker';
import { EstimatePicker } from './estimate-picker';
import { Icon } from './icon';
import type { IssuePickerProps } from './issue-picker';
import { IssueStatusIcon } from './issue-status-icon';
import { LabelChip } from './label-chip';
import { LabelsPicker } from './labels-picker';
import { MoreChip } from './more-chip';
import { PriorityIcon, priorityNames } from './priority-icon';
import { PriorityPicker } from './priority-picker';
import { DueDateDetail, EstimateDetail } from './row-details';
import { StatusPicker } from './status-picker';
import { Tooltip } from './tooltip';

/** What a cell needs of its row: whether its picker is open and how to open or close it. */
export type CellPicker = Pick<IssuePickerProps, 'open' | 'onOpenChange' | 'returnFocusTo'> & {
  /** Bulk edit (#453): the issues a pick changes, when the picker belongs to a marked row or opened by a key with marked rows. */
  applyTo?: readonly string[];
};

type CellButtonProps = {
  /** The cell's name for assistive tech: "Status: In Progress". The visible content is only the value. */
  name: string;
  /** The tooltip's words, "Set status" with its keycap. */
  action: string;
  shortcut?: ShortcutId;
  children: ReactNode;
  className?: string;
};

/**
 * An editable cell (`list/issue-row`, "Cell hover"): a button that opens its picker, above the row's stretched link. Only
 * the cell under the pointer is outlined, with a tooltip of the action and its key. Out of the tab order: the row is the
 * list's one tab stop and `S P A L` reach the cells (accessibility.md, "Keyboard selection vs focus"). The picker adds the
 * `ref`, `aria-expanded` and the click through `rest`.
 */
function CellButton({ name, action, shortcut, children, className, ...rest }: CellButtonProps) {
  const keyShortcuts = useAriaKeyShortcuts(shortcut);
  return (
    <Tooltip label={action} shortcut={shortcut}>
      <button
        type="button"
        aria-label={name}
        aria-haspopup="dialog"
        aria-keyshortcuts={keyShortcuts}
        className={cx(
          // One height for every cell, whatever its mark: the hover fills of a row line up.
          'relative z-10 flex h-28 shrink-0 items-center rounded-8 border border-transparent p-4 -m-5 touch-target',
          'outline-none transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing)',
          'hover:bg-surface-chip-hover hover:shadow-control hover:duration-(--motion-hover-in) aria-expanded:bg-surface-chip-hover aria-expanded:shadow-control',
          'focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid disabled:cursor-default disabled:hover:bg-transparent disabled:hover:shadow-none',
          className,
        )}
        {...rest}
        tabIndex={-1}
      >
        {children}
      </button>
    </Tooltip>
  );
}

export function StatusCell({ issue, picker }: { issue: SyncRow<'issue'>; picker: CellPicker }) {
  const { applyTo, ...open } = picker;
  const status = useIssueStatus(issue);
  const trigger = (
    <CellButton name={`Status: ${status.name}`} action="Set status" shortcut="issue.set-status">
      <IssueStatusIcon issue={issue} />
    </CellButton>
  );
  return applyTo ? (
    <BulkStatusPicker issueIds={applyTo} {...open} trigger={trigger} />
  ) : (
    <StatusPicker issueId={issue.id} {...open} trigger={trigger} />
  );
}

export function PriorityCell({ issue, picker }: { issue: SyncRow<'issue'>; picker: CellPicker }) {
  const { applyTo, ...open } = picker;
  const trigger = (
    <CellButton name={`Priority: ${priorityNames[issue.priority]}`} action="Set priority" shortcut="issue.set-priority">
      <PriorityIcon priority={issue.priority} />
    </CellButton>
  );
  return applyTo ? (
    <BulkPriorityPicker issueIds={applyTo} {...open} trigger={trigger} />
  ) : (
    <PriorityPicker issueId={issue.id} {...open} trigger={trigger} />
  );
}

function AssigneeButton({ assigneeId, ...rest }: { assigneeId: string | null }) {
  const user = useUser(assigneeId);
  const name = user ? personLabel(user) : null;
  return (
    <CellButton name={`Assignee: ${name ?? 'Unassigned'}`} action="Assign to…" shortcut="issue.assign" {...rest}>
      {/* The slot keeps its width without an assignee, so the date column stays under the other rows' dates. */}
      <span className="flex size-18 items-center justify-center">
        {user && name ? (
          <Avatar name={name} userId={user.id} size={18} />
        ) : (
          <Icon as={IconUser} className="text-text-tertiary opacity-0 group-hover/row:opacity-100" />
        )}
      </span>
    </CellButton>
  );
}

export function AssigneeCell({ issue, picker }: { issue: SyncRow<'issue'>; picker: CellPicker }) {
  const { applyTo, ...open } = picker;
  const trigger = <AssigneeButton assigneeId={issue.assignee_id} />;
  return (
    <span className="shrink-0 max-md:hidden">
      {applyTo ? (
        <BulkAssigneePicker issueIds={applyTo} {...open} trigger={trigger} />
      ) : (
        <AssigneePicker issueId={issue.id} {...open} trigger={trigger} />
      )}
    </span>
  );
}

/** Labels shown on a row before the "+n" chip (layout.md, "List row columns"). */
const SHOWN_LABELS = 2;

function LabelsButton({ issueId, ...rest }: { issueId: string }) {
  const labels = useIssueLabels(issueId);
  const hidden = labels.length - SHOWN_LABELS;
  const name = labels.length === 0 ? 'No labels' : labels.map((label) => label.name).join(', ');
  return (
    <CellButton name={`Labels: ${name}`} action="Add labels" shortcut="issue.add-labels" {...rest}>
      <span className="hidden min-h-18 min-w-16 items-center gap-6 @2xl:flex">
        {/* The space keeps the names apart in the text: "Bug UI", not "BugUI", which the button's name has (WCAG 2.5.3). */}
        {labels.slice(0, SHOWN_LABELS).map((label) => (
          <Fragment key={label.id}>
            <LabelChip color={label.color}>{label.name}</LabelChip>{' '}
          </Fragment>
        ))}
        {hidden > 0 && <MoreChip count={hidden} />}
        {labels.length === 0 && <span className="sr-only">No labels</span>}
      </span>
    </CellButton>
  );
}

/**
 * The labels cell. Hidden first when the row runs out of room (layout.md) and on phones; without labels it is an empty
 * 4 px-padded target that still opens the picker under the pointer, and `L` works on any row.
 */
export function LabelsCell({ issue, picker }: { issue: SyncRow<'issue'>; picker: CellPicker }) {
  const { applyTo, ...open } = picker;
  const trigger = <LabelsButton issueId={issue.id} />;
  return (
    <span className="shrink-0 max-md:hidden">
      {applyTo ? (
        <BulkLabelsPicker issueIds={applyTo} {...open} trigger={trigger} />
      ) : (
        <LabelsPicker issueId={issue.id} {...open} trigger={trigger} />
      )}
    </span>
  );
}

function EstimateButton({ issue, ...rest }: { issue: SyncRow<'issue'> }) {
  const scale = useEstimateScale(issue.project_id);
  const label = issue.estimate === null ? 'No estimate' : estimateName(scale, issue.estimate);
  return (
    <CellButton name={`Estimate: ${label}`} action="Set estimate" shortcut="issue.set-estimate" {...rest}>
      <span className="flex min-h-18 min-w-16 items-center">
        <EstimateDetail projectId={issue.project_id} estimate={issue.estimate} />
      </span>
    </CellButton>
  );
}

export function EstimateCell({ issue, picker }: { issue: SyncRow<'issue'>; picker: CellPicker }) {
  const { applyTo, ...open } = picker;
  const trigger = <EstimateButton issue={issue} />;
  return (
    <span className="shrink-0 max-md:hidden">
      {applyTo ? (
        <BulkEstimatePicker issueIds={applyTo} {...open} trigger={trigger} />
      ) : (
        <EstimatePicker issueId={issue.id} {...open} trigger={trigger} />
      )}
    </span>
  );
}

function DueDateButton({ issue, ...rest }: { issue: SyncRow<'issue'> }) {
  const today = useToday();
  const label = issue.due_date === null ? 'No due date' : dueLabel(issue.due_date);
  // The name replaces what the cell shows, so it has to say "overdue" itself (accessibility.md, never color alone).
  const overdue = isOverdue(issue.due_date, issue.status, today) ? ', overdue' : '';
  return (
    <CellButton name={`Due date: ${label}${overdue}`} action="Set due date" shortcut="issue.set-due-date" {...rest}>
      <span className="flex min-h-18 min-w-16 items-center">
        <DueDateDetail dueDate={issue.due_date} status={issue.status} />
      </span>
    </CellButton>
  );
}

export function DueDateCell({ issue, picker }: { issue: SyncRow<'issue'>; picker: CellPicker }) {
  const { applyTo, ...open } = picker;
  const trigger = <DueDateButton issue={issue} />;
  return (
    <span className="shrink-0 max-md:hidden">
      {applyTo ? (
        <BulkDueDatePicker issueIds={applyTo} {...open} trigger={trigger} />
      ) : (
        <DueDatePicker issueId={issue.id} {...open} trigger={trigger} />
      )}
    </span>
  );
}

/**
 * A picker with no cell to hang from: a card, or a row whose property is not shown (#694). Its anchor is an invisible
 * button over the whole card or row, and it opens below it.
 */
export function AnchoredPicker({ issueId, name, picker }: { issueId: string; name: RowPicker; picker: CellPicker }) {
  const { applyTo, ...open } = picker;
  const anchor = (
    <button type="button" tabIndex={-1} aria-hidden className="pointer-events-none absolute inset-0 outline-none" />
  );
  switch (name) {
    case 'status':
      return applyTo ? (
        <BulkStatusPicker issueIds={applyTo} {...open} trigger={anchor} />
      ) : (
        <StatusPicker issueId={issueId} {...open} trigger={anchor} />
      );
    case 'priority':
      return applyTo ? (
        <BulkPriorityPicker issueIds={applyTo} {...open} trigger={anchor} />
      ) : (
        <PriorityPicker issueId={issueId} {...open} trigger={anchor} />
      );
    case 'assignee':
      return applyTo ? (
        <BulkAssigneePicker issueIds={applyTo} {...open} trigger={anchor} />
      ) : (
        <AssigneePicker issueId={issueId} {...open} trigger={anchor} />
      );
    case 'labels':
      return applyTo ? (
        <BulkLabelsPicker issueIds={applyTo} {...open} trigger={anchor} />
      ) : (
        <LabelsPicker issueId={issueId} {...open} trigger={anchor} />
      );
    case 'estimate':
      return applyTo ? (
        <BulkEstimatePicker issueIds={applyTo} {...open} trigger={anchor} />
      ) : (
        <EstimatePicker issueId={issueId} {...open} trigger={anchor} />
      );
    case 'due_date':
      return applyTo ? (
        <BulkDueDatePicker issueIds={applyTo} {...open} trigger={anchor} />
      ) : (
        <DueDatePicker issueId={issueId} {...open} trigger={anchor} />
      );
  }
}

/** The picker of a row that is open, if any, as the props of that cell; closing puts focus back on the row. */
export function cellPicker(
  open: RowPicker | null,
  name: RowPicker,
  onChange: (picker: RowPicker, open: boolean) => void,
  returnFocusTo: () => HTMLElement | null,
  applyTo?: readonly string[] | null,
): CellPicker {
  const picker: CellPicker = { open: open === name, onOpenChange: (next) => onChange(name, next), returnFocusTo };
  // Only the open picker of a bulk change is the bulk one; the others stay what they were.
  return open === name && applyTo ? { ...picker, applyTo } : picker;
}
