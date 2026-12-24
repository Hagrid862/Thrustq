'use client';

/**
 * The properties a row or a card shows only when asked to (#694, display options). Each reads its own data, so a row
 * that doesn't show one doesn't ask for it.
 */
import { IconCalendar, IconCalendarExclamation, IconMessage, IconSubtask } from '@tabler/icons-react';
import { cycleLabel, type IssueStatus } from '@thrustq/shared';
import { useCommentCount, useSubIssueProgress } from '../lib/board/card-details';
import { dueLabel } from '../lib/board/format-due';
import { isOverdue } from '../lib/issue/due-date';
import { fullDate, listDate } from '../lib/list/format-date';
import { useRow } from '../lib/store';
import { CardDetail } from './card-detail';
import { useToday } from './due-date-picker';

export function DueDateDetail({ dueDate, status }: { dueDate: string | null; status: IssueStatus }) {
  const today = useToday();
  if (dueDate === null) return null;
  const overdue = isOverdue(dueDate, status, today);
  return (
    <CardDetail
      // A shape of its own too, so that an overdue date doesn't rest on the color (accessibility.md).
      icon={overdue ? IconCalendarExclamation : IconCalendar}
      text={dueLabel(dueDate)}
      reading={overdue ? `Due ${dueLabel(dueDate)}, overdue` : `Due ${dueLabel(dueDate)}`}
      tone={overdue ? 'danger' : undefined}
    />
  );
}

export function SubIssuesDetail({ issueId }: { issueId: string }) {
  const progress = useSubIssueProgress(issueId);
  if (!progress) return null;
  return (
    <CardDetail
      icon={IconSubtask}
      text={`${progress.done}/${progress.total}`}
      reading={`${progress.done} of ${progress.total} sub-issues done`}
    />
  );
}

export function CommentsDetail({ issueId }: { issueId: string }) {
  const comments = useCommentCount(issueId);
  if (comments === 0) return null;
  return (
    <CardDetail
      icon={IconMessage}
      text={String(comments)}
      reading={`${comments} ${comments === 1 ? 'comment' : 'comments'}`}
    />
  );
}

export function CycleDetail({ cycleId, className }: { cycleId: string | null; className?: string }) {
  const cycle = useRow('cycle', cycleId);
  if (!cycle) return null;
  return <span className={className}>{cycleLabel(cycle)}</span>;
}

export function DateDetail({ at, label, className }: { at: string; label: 'Created' | 'Updated'; className?: string }) {
  return (
    <time dateTime={at} title={label === 'Created' ? fullDate(at) : `${label} ${fullDate(at)}`} className={className}>
      {listDate(at)}
    </time>
  );
}
