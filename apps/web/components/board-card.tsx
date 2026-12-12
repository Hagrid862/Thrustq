'use client';

import { IconCalendar, IconMessage, IconSubtask } from '@tabler/icons-react';
import { hasIssueNumber } from '@thrustq/shared';
import Link from 'next/link';
import { memo, type RefObject, useCallback, useRef } from 'react';
import { useCommentCount, useSubIssueProgress } from '../lib/board/card-details';
import { dueLabel } from '../lib/board/format-due';
import { cx } from '../lib/cx';
import { issueKey } from '../lib/issue/issue-key';
import type { RowPicker } from '../lib/list/use-row-shortcuts';
import { routes } from '../lib/routes';
import { personLabel, useIssue, useIssueLabels, useUser } from '../lib/store';
import { AssigneePicker } from './assignee-picker';
import { Avatar } from './avatar';
import { Icon } from './icon';
import { cellPicker } from './issue-row-cells';
import { LabelChip } from './label-chip';
import { LabelsPicker } from './labels-picker';
import { MoreChip } from './more-chip';
import { PriorityIcon } from './priority-icon';
import { PriorityPicker } from './priority-picker';
import { StatusPicker } from './status-picker';

type Props = {
  issueId: string;
  /** The project prefix and the workspace slug of the address: the card's link. */
  prefix: string;
  workspace: string;
  /** Keyboard selection (#191): `surface/selected` and the inner `accent/focus` outline, and the card's pickers. */
  selected?: boolean;
  /** Which of this card's pickers is open, if any. Always `null` for a card that isn't the one the person is editing. */
  picker?: RowPicker | null;
  /** A picker of a card opened or closed. Stable, so cards that didn't change don't re-render. */
  onPicker?: (issueId: string, picker: RowPicker, open: boolean) => void;
  /**
   * Drag states (#192, `board/card` `State`). `ghost`: the dashed slot where the card left, its content kept for the
   * size but hidden. `dragging`: the lifted copy that follows the pointer, level 3 with no tilt. `lifted` (#191): the
   * card picked up with `Space`, level 3 where it is while the status it would land in is chosen.
   */
  drag?: 'ghost' | 'dragging' | 'lifted';
};

/** Labels shown on a card before the "+n" chip (components.md, `board/card`). */
const SHOWN_LABELS = 2;

function CardLabels({ issueId }: { issueId: string }) {
  const labels = useIssueLabels(issueId);
  if (labels.length === 0) return null;
  const hidden = labels.length - SHOWN_LABELS;
  return (
    // One line that clips: what doesn't fit is not shown.
    <div className="flex h-20 items-center gap-6 overflow-hidden">
      {labels.slice(0, SHOWN_LABELS).map((label) => (
        <LabelChip key={label.id} color={label.color}>
          {label.name}
        </LabelChip>
      ))}
      {hidden > 0 && <MoreChip count={hidden} />}
    </div>
  );
}

/** `Detail` 14 px icon and `type/small` text; the sentence for screen readers replaces both (accessibility.md). */
function Detail({ icon, text, reading }: { icon: typeof IconCalendar; text: string; reading: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-4 text-small text-text-tertiary">
      <Icon as={icon} size={14} className="text-text-secondary" />
      <span aria-hidden>{text}</span>
      <span className="sr-only">{reading}</span>
    </span>
  );
}

function CardDetails({ issueId, dueDate }: { issueId: string; dueDate: string | null }) {
  const progress = useSubIssueProgress(issueId);
  const comments = useCommentCount(issueId);
  if (dueDate === null && progress === null && comments === 0) return null;
  return (
    <div className="flex h-16 items-center gap-12 overflow-hidden">
      {dueDate !== null && <Detail icon={IconCalendar} text={dueLabel(dueDate)} reading={`Due ${dueLabel(dueDate)}`} />}
      {progress && (
        <Detail
          icon={IconSubtask}
          text={`${progress.done}/${progress.total}`}
          reading={`${progress.done} of ${progress.total} sub-issues done`}
        />
      )}
      {comments > 0 && (
        <Detail
          icon={IconMessage}
          text={String(comments)}
          reading={`${comments} ${comments === 1 ? 'comment' : 'comments'}`}
        />
      )}
    </div>
  );
}

/**
 * The pickers of the selected card (F8, #191), for `S P A L`. A card has no cells to click, so each picker is anchored
 * to an invisible button over the whole card and opens below it. They are the list's own pickers: a pick is one
 * mutation, optimistic and offline capable, and closing puts focus back on the card.
 */
function CardPickers({
  issueId,
  picker,
  onPicker,
  card,
}: {
  issueId: string;
  picker: RowPicker | null;
  onPicker: (issueId: string, picker: RowPicker, open: boolean) => void;
  card: RefObject<HTMLElement | null>;
}) {
  const change = useCallback((name: RowPicker, open: boolean) => onPicker(issueId, name, open), [issueId, onPicker]);
  const back = useCallback(() => card.current?.closest<HTMLElement>('[data-selection-item]') ?? null, [card]);
  const anchor = (
    <button type="button" tabIndex={-1} aria-hidden className="pointer-events-none absolute inset-0 outline-none" />
  );
  return (
    <>
      <StatusPicker issueId={issueId} trigger={anchor} {...cellPicker(picker, 'status', change, back)} />
      <PriorityPicker issueId={issueId} trigger={anchor} {...cellPicker(picker, 'priority', change, back)} />
      <AssigneePicker issueId={issueId} trigger={anchor} {...cellPicker(picker, 'assignee', change, back)} />
      <LabelsPicker issueId={issueId} trigger={anchor} {...cellPicker(picker, 'labels', change, back)} />
    </>
  );
}

/**
 * `board/card` (components.md, #111): priority, ID and assignee, the title and at most two rows under it, the due
 * date, sub-issue and comment counts, then up to two labels. 284 px wide, `surface/raised` with a `border/default` edge.
 * The title is the card's link, stretched over the whole card (to the issue's UUID until the server has numbered it, like
 * the list row), so drag (#192) and keyboard selection (#191) can take the card as one target. It reads its own issue,
 * so a change to one issue re-renders one card.
 */
export const BoardCard = memo(function BoardCard({
  issueId,
  prefix,
  workspace,
  selected = false,
  picker = null,
  onPicker,
  drag,
}: Props) {
  const card = useRef<HTMLDivElement>(null);
  const issue = useIssue(issueId);
  const assignee = useUser(issue?.assignee_id);
  if (!issue) return null;
  const key = issueKey(prefix, issue);

  return (
    <div
      ref={card}
      data-issue-id={issueId}
      className={cx(
        'group/card relative flex w-full flex-col gap-8 rounded-8 border p-12',
        drag === 'ghost' && 'border-dashed border-border-strong',
        drag === 'dragging' && 'border-border-strong bg-surface-overlay shadow-overlay',
        drag === 'lifted' &&
          'border-border-strong bg-surface-overlay shadow-overlay outline-1 -outline-offset-1 outline-accent-focus',
        !drag &&
          'transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)',
        !drag &&
          (selected
            ? 'border-border-default bg-surface-selected outline-1 -outline-offset-1 outline-accent-focus'
            : 'border-border-default bg-surface-raised hover:border-border-strong hover:bg-surface-chip-hover'),
      )}
    >
      {/* The ghost keeps the card's size and nothing else: hidden, it is not read and not focusable either. */}
      <div className={cx('flex flex-col gap-8', drag === 'ghost' && 'invisible')}>
        <div className="flex h-18 items-center gap-8">
          <PriorityIcon priority={issue.priority} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate text-small text-text-tertiary tabular-nums">{key}</span>
          {assignee && <Avatar name={personLabel(assignee)} userId={assignee.id} size={18} />}
        </div>
        <Link
          // The browser's own link drag would take the gesture from the board's drag (#192).
          draggable={false}
          // The card is the board's one tab stop (`useSelection`), and `Enter` on it opens the link.
          tabIndex={-1}
          href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
          className="line-clamp-2 break-words text-body text-text-primary outline-none after:absolute after:inset-0 after:content-['']"
        >
          {issue.title}
        </Link>
        <CardDetails issueId={issueId} dueDate={issue.due_date} />
        <CardLabels issueId={issueId} />
      </div>
      {selected && onPicker && <CardPickers issueId={issueId} picker={picker} onPicker={onPicker} card={card} />}
    </div>
  );
});
