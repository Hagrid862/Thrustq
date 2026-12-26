'use client';

import { DEFAULT_DISPLAY_OPTIONS, hasIssueNumber } from '@thrustq/shared';
import Link from 'next/link';
import { memo, useCallback } from 'react';
import { cx } from '../lib/cx';
import { type VisibleProperties, visibleProperties } from '../lib/display/options';
import { issueKey } from '../lib/issue/issue-key';
import { useEstimateScale } from '../lib/issue/use-estimate-scale';
import type { RowPicker } from '../lib/list/use-row-shortcuts';
import { routes } from '../lib/routes';
import { useIssueStatus } from '../lib/status/use-statuses';
import { personLabel, useIsBlocked, useIssue, useRow, useUser } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { usePhone } from '../lib/use-phone';
import type { SelectionItemProps } from '../lib/use-selection';
import { BlockedMark } from './blocked-mark';
import { Checkbox } from './checkbox';
import {
  AnchoredPicker,
  AssigneeCell,
  cellPicker,
  DueDateCell,
  EstimateCell,
  LabelsCell,
  PriorityCell,
  StatusCell,
} from './issue-row-cells';
import { PhoneRowMeta } from './issue-row-meta';
import { priorityNames } from './priority-icon';
import { CommentsDetail, CycleDetail, DateDetail, SubIssuesDetail } from './row-details';
import { SlaBadge } from './sla-badge';

type Props = {
  issueId: string;
  /** What the selection and the pickers call this row (`itemKey`), when it isn't the issue's ID (label grouping). */
  itemKey?: string;
  /** The properties the display options show (#694). Keep it stable. */
  properties?: VisibleProperties;
  /** The workspace slug of the address: the row's link. */
  workspace: string;
  /**
   * A new assignment (F16, D24): the 6 px dot in the left padding. The list asks the store once for all its rows, so a
   * row doesn't. Part of the row's accessible name, which is what the keyboard selection reads: the dot is hidden.
   */
  isNew?: boolean;
  /** The keyboard selection's props for this row (`useSelection().itemProps`): the roving tab stop, the marks, focus. */
  item: SelectionItemProps;
  /** Which of this row's pickers is open, if any. Always `null` for a row that isn't the one the person is editing. */
  picker: RowPicker | null;
  /** A picker of a row opened or closed. Stable, so rows that didn't change don't re-render. */
  onPicker: (itemKey: string, picker: RowPicker, open: boolean) => void;
  /** Bulk edit (#453): the issues a pick of the open picker changes, for the row that has one open; `null` for its own issue only. */
  targets?: readonly string[] | null;
  /**
   * Bulk edit (#453): the row has a checkbox in its left gutter, shown on hover, on focus and while any row of the
   * list is marked. `range` is a `Shift+click`. Left out on phone web, which keeps one selection. Stable.
   */
  onCheck?: (itemKey: string, range: boolean) => void;
};

const DATE_COLUMN = 'w-col-date shrink-0 whitespace-nowrap text-right text-small text-text-tertiary';

/** What a row shows without display options: those of a project's list grouped by status. */
const LIST_PROPERTIES = visibleProperties(DEFAULT_DISPLAY_OPTIONS, {
  kind: 'project',
  layout: 'list',
  grouping: 'status',
});

/**
 * `list/issue-row` (components.md, layout.md "List row columns"): priority, ID, status, title, labels, assignee (the
 * project in My issues, F10) and date, unless the display options say otherwise (#694), 36 px high. A phone row is two
 * lines, 56 px: priority, status and title, then under the title the ID and the rest of what the row shows, to read
 * only. The title is the row's link, stretched
 * over the whole row (to the issue's UUID until the server has numbered it, like the issue page); priority, status,
 * labels and assignee are buttons above it that open their picker (F8, #109). It reads its own issue, so a change to
 * one issue re-renders one row.
 *
 * In My issues a new assignment (F16, D24) has a 6 px dot in the left padding. The row is the keyboard selection's item (accessibility.md): focusable on its own, with the one roving tab stop, so
 * a screen reader announces it as a whole; the link and the cells are out of the tab order and `Enter`, `S`, `P`, `A`, `L`
 * and `I` act on the row. The keyboard's row has a 1 px `accent/focus` inner outline, not the focus ring; a row marked for
 * bulk edit is `surface/marked` with its checkbox checked.
 */
export const IssueRow = memo(function IssueRow({
  issueId,
  itemKey = issueId,
  properties = LIST_PROPERTIES,
  workspace,
  isNew = false,
  item,
  picker,
  onPicker,
  targets = null,
  onCheck,
}: Props) {
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const assignee = useUser(issue?.assignee_id);
  const blocked = useIsBlocked(issueId, useSyncIdentity()?.userId);
  const estimates = useEstimateScale(issue?.project_id) !== 'none';
  const status = useIssueStatus(issue);
  const phone = usePhone();
  const change = useCallback((name: RowPicker, open: boolean) => onPicker(itemKey, name, open), [itemKey, onPicker]);
  // Closing a picker puts focus back on the row (not the cell), so `Enter` opens the issue and `J` / `K` go on.
  const row = useCallback(
    () => document.querySelector<HTMLElement>(`[data-item-key="${CSS.escape(itemKey)}"]`),
    [itemKey],
  );
  // A project that isn't in the copy can't happen in the normal flow: a pull drops the issues of a project the person
  // lost access to (D9). The row is left out, as an issue that went, rather than drawn without its ID.
  if (!issue || !project) return null;
  const key = issueKey(project.prefix, issue);
  const summary = [
    `${key}: ${issue.title}`,
    status.name,
    priorityNames[issue.priority],
    assignee ? `assigned to ${personLabel(assignee)}` : 'unassigned',
    ...(blocked ? ['blocked'] : []),
    ...(isNew ? ['new assignment'] : []),
    // Bulk edit (#453): which rows are in the selection, said with the row (`aria-selected` is not a role of this group).
    ...(item['data-marked'] === undefined ? [] : ['selected']),
  ].join(', ');

  const marked = item['data-marked'] !== undefined;
  // Whether the row has a cell to hang this picker from. A phone row has only its priority and status.
  const drawsCell = (name: RowPicker) =>
    properties[name] && (name !== 'estimate' || estimates) && (!phone || name === 'priority' || name === 'status');
  const link = (
    <Link
      href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
      tabIndex={-1}
      className="block min-w-0 flex-1 truncate text-body text-text-primary outline-none after:absolute after:inset-0 after:content-['']"
    >
      {issue.title}
    </Link>
  );
  const priority = properties.priority && (
    <PriorityCell issue={issue} picker={cellPicker(picker, 'priority', change, row, targets)} />
  );
  const statusCell = properties.status && (
    <StatusCell issue={issue} picker={cellPicker(picker, 'status', change, row, targets)} />
  );
  const issueIdCell = properties.id && (
    <span className="min-w-col-id shrink-0 whitespace-nowrap text-small text-text-tertiary tabular-nums" translate="no">
      {key}
    </span>
  );
  const dot = isNew && (
    // `New` (components.md): 6 px, `accent/text`, in the left padding: under the checkbox's place on a wide window,
    // beside the first line on a phone, as the Inbox's unread dot.
    <span
      aria-hidden
      data-new-assignment=""
      className={cx(
        'pointer-events-none absolute size-6 rounded-full bg-accent-text forced-colors:bg-[CanvasText]',
        phone ? 'top-16 left-5' : 'top-1/2 -translate-y-1/2',
        !phone && (onCheck ? 'left-13 group-focus-within/row:hidden group-hover/row:hidden' : 'left-5'),
        !phone && onCheck && (marked ? 'hidden' : 'group-data-marking/marks:hidden'),
      )}
    />
  );

  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled row of the list, not a form control group (a `fieldset`).
    <div
      {...item}
      role="group"
      aria-label={summary}
      aria-current={item['data-selected'] === undefined ? undefined : 'true'}
      data-issue-id={issueId}
      data-item-key={itemKey}
      className={cx(
        'group/row @container relative flex rounded-8 px-16 outline-none',
        // Phones: two fixed lines. The CSS and `IssueList`'s row heights must agree.
        phone ? 'h-56 flex-col justify-center gap-2' : 'h-row items-center gap-12',
        onCheck && 'pl-32',
        'transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-hover hover:duration-(--motion-hover-in)',
        'data-marked:bg-surface-marked data-marked:hover:bg-surface-marked',
        'data-selected:outline-1 data-selected:-outline-offset-1 data-selected:outline-accent-focus data-selected:outline-solid',
      )}
    >
      {onCheck && (
        <Checkbox
          label={<span className="sr-only">Select {key}</span>}
          checked={marked}
          tabIndex={-1}
          onChange={(event) => onCheck(itemKey, (event.nativeEvent as MouseEvent).shiftKey === true)}
          className={cx(
            'absolute! top-1/2 left-8 z-10 -translate-y-1/2',
            !marked &&
              'opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 group-data-marking/marks:opacity-100',
          )}
        />
      )}
      {dot}
      {phone ? (
        <>
          <span className="flex min-w-0 items-center gap-8">
            {priority}
            {statusCell}
            {link}
            {blocked && <BlockedMark />}
          </span>
          <span className="flex min-w-0 items-center gap-8">
            {/* The second line starts under the title: the widths of the priority and status icons above it. */}
            {properties.priority && <span aria-hidden className="w-16 shrink-0" />}
            {properties.status && <span aria-hidden className="w-14 shrink-0" />}
            {issueIdCell}
            <PhoneRowMeta issue={issue} properties={properties} project={project.name} assignee={assignee} />
          </span>
        </>
      ) : (
        <>
          {priority}
          {issueIdCell}
          {statusCell}
          {link}
          {blocked && <BlockedMark />}
          {(properties.sub_issues || properties.comments) && (
            <span className="flex shrink-0 gap-12 empty:hidden">
              {properties.sub_issues && <SubIssuesDetail issueId={issueId} />}
              {properties.comments && <CommentsDetail issueId={issueId} />}
            </span>
          )}
          {properties.labels && (
            <LabelsCell issue={issue} picker={cellPicker(picker, 'labels', change, row, targets)} />
          )}
          {/* As the date: only on a row that has one, while the team uses estimates. */}
          {properties.estimate && estimates && (issue.estimate !== null || picker === 'estimate') && (
            <EstimateCell issue={issue} picker={cellPicker(picker, 'estimate', change, row, targets)} />
          )}
          {/* Only on a row that has a date, left of the columns of a fixed width, so those stay in line (#702). */}
          <SlaBadge times={issue} running />
          {properties.due_date && (issue.due_date !== null || picker === 'due_date') && (
            <DueDateCell issue={issue} picker={cellPicker(picker, 'due_date', change, row, targets)} />
          )}
          {properties.project && (
            <span className="w-112 shrink-0 truncate text-small text-text-tertiary max-xl:w-72">{project.name}</span>
          )}
          {properties.cycle && (
            // The column keeps its width without a cycle, so the ones after it line up.
            <span className="w-72 shrink-0 truncate text-small text-text-tertiary">
              <CycleDetail cycleId={issue.cycle_id} />
            </span>
          )}
          {properties.assignee && (
            <AssigneeCell issue={issue} picker={cellPicker(picker, 'assignee', change, row, targets)} />
          )}
          {properties.created && <DateDetail at={issue.created_at} label="Created" className={DATE_COLUMN} />}
          {properties.updated && <DateDetail at={issue.updated_at} label="Updated" className={DATE_COLUMN} />}
        </>
      )}
      {/* A key opens a picker whether or not the row shows its cell. */}
      {picker !== null && !drawsCell(picker) && (
        <AnchoredPicker issueId={issueId} name={picker} picker={cellPicker(picker, picker, change, row, targets)} />
      )}
    </div>
  );
});
