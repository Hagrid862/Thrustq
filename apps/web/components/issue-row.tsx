'use client';

import { hasIssueNumber } from '@thrustq/shared';
import Link from 'next/link';
import { memo, useCallback } from 'react';
import { cx } from '../lib/cx';
import { issueKey } from '../lib/issue/issue-key';
import { fullDate, listDate } from '../lib/list/format-date';
import type { RowPicker } from '../lib/list/use-row-shortcuts';
import { routes } from '../lib/routes';
import { personLabel, useIsBlocked, useIssue, useRow, useUser } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import type { SelectionItemProps } from '../lib/use-selection';
import { BlockedMark } from './blocked-mark';
import { AssigneeCell, cellPicker, LabelsCell, PriorityCell, StatusCell } from './issue-row-cells';
import { priorityNames } from './priority-icon';
import { statusNames } from './status-icon';

type Props = {
  issueId: string;
  /** The workspace slug of the address: the row's link. */
  workspace: string;
  /** My issues (F10): the Project column replaces the assignee's, which is always you. */
  showProject?: boolean;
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
  onPicker: (issueId: string, picker: RowPicker, open: boolean) => void;
};

/**
 * `list/issue-row` (components.md, layout.md "List row columns"): priority, ID, status, title, labels, assignee (the
 * project in My issues, F10) and date, 36 px high (44 on phones, which keep only priority, ID, status and title). The title is the row's link, stretched
 * over the whole row (to the issue's UUID until the server has numbered it, like the issue page); priority, status,
 * labels and assignee are buttons above it that open their picker (F8, #109). It reads its own issue, so a change to
 * one issue re-renders one row.
 *
 * In My issues a new assignment (F16, D24) has a 6 px dot in the left padding. The row is the keyboard selection's item (accessibility.md): focusable on its own, with the one roving tab stop, so
 * a screen reader announces it as a whole; the link and the cells are out of the tab order and `Enter`, `S`, `P`, `A`, `L`
 * and `I` act on the row. Selected, it is `surface/selected` with a 1 px `accent/focus` inner outline, not the focus ring.
 */
export const IssueRow = memo(function IssueRow({
  issueId,
  workspace,
  showProject = false,
  isNew = false,
  item,
  picker,
  onPicker,
}: Props) {
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const assignee = useUser(issue?.assignee_id);
  const blocked = useIsBlocked(issueId, useSyncIdentity()?.userId);
  const change = useCallback((name: RowPicker, open: boolean) => onPicker(issueId, name, open), [issueId, onPicker]);
  // Closing a picker puts focus back on the row (not the cell), so `Enter` opens the issue and `J` / `K` go on.
  const row = useCallback(
    () => document.querySelector<HTMLElement>(`[data-issue-id="${CSS.escape(issueId)}"]`),
    [issueId],
  );
  // A project that isn't in the copy can't happen in the normal flow: a pull drops the issues of a project the person
  // lost access to (D9). The row is left out, as an issue that went, rather than drawn without its ID.
  if (!issue || !project) return null;
  const key = issueKey(project.prefix, issue);
  const summary = [
    `${key}: ${issue.title}`,
    statusNames[issue.status],
    priorityNames[issue.priority],
    assignee ? `assigned to ${personLabel(assignee)}` : 'unassigned',
    ...(blocked ? ['blocked'] : []),
    ...(isNew ? ['new assignment'] : []),
  ].join(', ');

  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled row of the list, not a form control group (a `fieldset`).
    <div
      {...item}
      role="group"
      aria-label={summary}
      aria-current={item['data-selected'] === undefined ? undefined : 'true'}
      data-issue-id={issueId}
      className={cx(
        'group/row @container relative flex h-row items-center gap-12 rounded-6 px-16 outline-none max-md:h-44',
        'transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-hover hover:duration-(--motion-hover-in)',
        'data-selected:bg-surface-selected data-selected:outline-1 data-selected:-outline-offset-1 data-selected:outline-accent-focus data-selected:outline-solid',
      )}
    >
      {isNew && (
        // `New` (components.md): 6 px, `accent/text`, centred in the 16 px left padding, before the priority.
        <span
          aria-hidden
          data-new-assignment=""
          className="pointer-events-none absolute top-1/2 left-5 size-6 -translate-y-1/2 rounded-full bg-accent-text"
        />
      )}
      <PriorityCell issue={issue} picker={cellPicker(picker, 'priority', change, row)} />
      <span className="min-w-col-id shrink-0 whitespace-nowrap text-small text-text-tertiary tabular-nums">{key}</span>
      <StatusCell issue={issue} picker={cellPicker(picker, 'status', change, row)} />
      <Link
        href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
        tabIndex={-1}
        className="block min-w-0 flex-1 truncate text-body text-text-primary outline-none after:absolute after:inset-0 after:content-['']"
      >
        {issue.title}
      </Link>
      {blocked && <BlockedMark />}
      <LabelsCell issue={issue} picker={cellPicker(picker, 'labels', change, row)} />
      {showProject ? (
        <span className="w-72 shrink-0 truncate text-small text-text-tertiary max-md:hidden">{project.name}</span>
      ) : (
        <AssigneeCell issue={issue} picker={cellPicker(picker, 'assignee', change, row)} />
      )}
      <time
        dateTime={issue.created_at}
        title={fullDate(issue.created_at)}
        className="w-col-date shrink-0 whitespace-nowrap text-right text-small text-text-tertiary max-md:hidden"
      >
        {listDate(issue.created_at)}
      </time>
    </div>
  );
});
