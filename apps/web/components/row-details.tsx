'use client';

/**
 * The properties a row or a card shows only when asked to (#694, display options). Each reads its own data, so a row
 * that doesn't show one doesn't ask for it.
 */
import { IconCalendar, IconMessage, IconSubtask } from '@tabler/icons-react';
import { cycleLabel } from '@thrustq/shared';
import { useCommentCount, useSubIssueProgress } from '../lib/board/card-details';
import { dueLabel } from '../lib/board/format-due';
import { fullDate, listDate } from '../lib/list/format-date';
import { useRow } from '../lib/store';
import { CardDetail } from './card-detail';

export function DueDateDetail({ dueDate }: { dueDate: string | null }) {
  if (dueDate === null) return null;
  return <CardDetail icon={IconCalendar} text={dueLabel(dueDate)} reading={`Due ${dueLabel(dueDate)}`} />;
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
