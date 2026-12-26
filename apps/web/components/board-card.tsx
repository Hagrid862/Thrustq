'use client';

import { DEFAULT_DISPLAY_OPTIONS, hasIssueNumber, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { memo, type RefObject, useCallback, useRef } from 'react';
import { cx } from '../lib/cx';
import { type VisibleProperties, visibleProperties } from '../lib/display/options';
import { issueKey } from '../lib/issue/issue-key';
import type { RowPicker } from '../lib/list/use-row-shortcuts';
import { routes } from '../lib/routes';
import { personLabel, useIsBlocked, useIssue, useIssueLabels, useRow, useUser } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { Avatar } from './avatar';
import { BlockedMark } from './blocked-mark';
import { AnchoredPicker, cellPicker } from './issue-row-cells';
import { IssueStatusIcon } from './issue-status-icon';
import { LabelChip } from './label-chip';
import { MoreChip } from './more-chip';
import { PriorityIcon } from './priority-icon';
import { PRIORITY_TINT } from './priority-wash';
import { CommentsDetail, CycleDetail, DateDetail, DueDateDetail, EstimateDetail, SubIssuesDetail } from './row-details';
import { SlaBadge } from './sla-badge';

type Props = {
  issueId: string;
  /** What the selection and the pickers call this card (`itemKey`), when it isn't the issue's ID (label grouping). */
  itemKey?: string;
  /** The properties the display options show (#694). Keep it stable. */
  properties?: VisibleProperties;
  /** The workspace slug of the address: the card's link. The ID's prefix is the issue's own project's. */
  workspace: string;
  /**
   * Keyboard selection (#191): the inner `accent/focus` outline and the card's pickers. A card keeps its priority wash;
   * without one it takes `surface/selected`.
   */
  selected?: boolean;
  /** Bulk edit (#453): one of the marked cards, `surface/selected` and a bar on its left edge. */
  marked?: boolean;
  /** The issues a pick of this card's open picker changes, when it is a bulk change. */
  targets?: readonly string[] | null;
  /** Which of this card's pickers is open, if any. Always `null` for a card that isn't the one the person is editing. */
  picker?: RowPicker | null;
  /** A picker of a card opened or closed. Stable, so cards that didn't change don't re-render. */
  onPicker?: (itemKey: string, picker: RowPicker, open: boolean) => void;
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
    <div className="flex h-20 items-center gap-6 overflow-hidden *:border-transparent! *:bg-text-primary/7">
      {labels.slice(0, SHOWN_LABELS).map((label) => (
        <LabelChip key={label.id} color={label.color}>
          {label.name}
        </LabelChip>
      ))}
      {hidden > 0 && <MoreChip count={hidden} />}
    </div>
  );
}

function CardDetails({ issue, properties }: { issue: SyncRow<'issue'>; properties: VisibleProperties }) {
  return (
    // Gone when none of them has anything to say.
    <div className="flex h-16 items-center gap-12 overflow-hidden empty:hidden">
      {properties.estimate && <EstimateDetail projectId={issue.project_id} estimate={issue.estimate} />}
      {properties.due_date && <DueDateDetail dueDate={issue.due_date} status={issue.status} />}
      <SlaBadge times={issue} running />
      {properties.sub_issues && <SubIssuesDetail issueId={issue.id} />}
      {properties.comments && <CommentsDetail issueId={issue.id} />}
      {properties.project && <ProjectDetail projectId={issue.project_id} />}
      {properties.cycle && <CycleDetail cycleId={issue.cycle_id} className="truncate text-small text-text-tertiary" />}
      {properties.created && (
        <DateDetail at={issue.created_at} label="Created" className="shrink-0 text-small text-text-tertiary" />
      )}
      {properties.updated && (
        <DateDetail at={issue.updated_at} label="Updated" className="shrink-0 text-small text-text-tertiary" />
      )}
    </div>
  );
}

function ProjectDetail({ projectId }: { projectId: string }) {
  const project = useRow('project', projectId);
  if (!project) return null;
  return <span className="truncate text-small text-text-tertiary">{project.name}</span>;
}

const PICKERS: readonly RowPicker[] = ['status', 'priority', 'assignee', 'labels', 'estimate', 'due_date'];

/**
 * The pickers of the selected card (F8, #191), for `S P A L ⇧E ⇧D`. A card has no cells to click, so each picker is anchored
 * to an invisible button over the whole card and opens below it. They are the list's own pickers: a pick is one
 * mutation, optimistic and offline capable, and closing puts focus back on the card.
 */
function CardPickers({
  issueId,
  itemKey,
  picker,
  onPicker,
  card,
  targets,
}: {
  issueId: string;
  itemKey: string;
  picker: RowPicker | null;
  onPicker: (itemKey: string, picker: RowPicker, open: boolean) => void;
  card: RefObject<HTMLElement | null>;
  targets: readonly string[] | null;
}) {
  const change = useCallback((name: RowPicker, open: boolean) => onPicker(itemKey, name, open), [itemKey, onPicker]);
  const back = useCallback(() => card.current?.closest<HTMLElement>('[data-selection-item]') ?? null, [card]);
  // Bulk edit (#453): the open picker of a marked selection changes every marked card.
  return PICKERS.map((name) => (
    <AnchoredPicker key={name} issueId={issueId} name={name} picker={cellPicker(picker, name, change, back, targets)} />
  ));
}

/** What a card shows without display options: those of a board grouped by status. */
const BOARD_PROPERTIES = visibleProperties(DEFAULT_DISPLAY_OPTIONS, {
  kind: 'project',
  layout: 'board',
  grouping: 'status',
});

/**
 * `board/card` (components.md, #111): the title first, then at most two rows under it, the due date, sub-issue and
 * comment counts and up to two labels, and at the bottom priority, ID and assignee. 284 px wide, `surface/raised` with `shadow/card` and no visible border.
 * The title is the card's link, stretched over the whole card (to the issue's UUID until the server has numbered it, like
 * the list row), so drag (#192) and keyboard selection (#191) can take the card as one target. It reads its own issue,
 * so a change to one issue re-renders one card.
 */
export const BoardCard = memo(function BoardCard({
  issueId,
  itemKey = issueId,
  properties = BOARD_PROPERTIES,
  workspace,
  selected = false,
  marked = false,
  targets = null,
  picker = null,
  onPicker,
  drag,
}: Props) {
  const card = useRef<HTMLDivElement>(null);
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const assignee = useUser(issue?.assignee_id);
  const blocked = useIsBlocked(issueId, useSyncIdentity()?.userId);
  // A cycle's board spans projects, so each card reads its own. A project that isn't in the copy leaves the card out, as the row does.
  if (!issue || !project) return null;
  const key = issueKey(project.prefix, issue);

  return (
    <div
      ref={card}
      data-issue-id={issueId}
      className={cx(
        'group/card relative flex w-full flex-col gap-8 rounded-12 border bg-origin-border p-16',
        drag === 'ghost' && 'border-dashed border-border-strong',
        drag === 'dragging' && 'border-transparent bg-surface-overlay shadow-overlay',
        drag === 'lifted' &&
          'border-transparent bg-surface-overlay shadow-raised outline-1 -outline-offset-1 outline-accent-focus forced-colors:outline-2 forced-colors:-outline-offset-3 forced-colors:outline-[Highlight]',
        !drag &&
          'transition-[color,background-color,box-shadow] duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)',
        !drag &&
          (selected
            ? cx(
                'border-transparent shadow-control outline-1 -outline-offset-1 outline-accent-focus forced-colors:outline-2 forced-colors:-outline-offset-3 forced-colors:outline-[Highlight]',
                // A priority's wash stays, over the card's own surface: over the selected fill the small grey text would
                // be under 4.5:1. A card without one, and a marked card, take the fill.
                marked || issue.priority === 'none'
                  ? 'bg-surface-selected'
                  : cx('bg-surface-raised', PRIORITY_TINT[issue.priority]),
              )
            : marked
              ? 'border-transparent bg-surface-selected shadow-control'
              : cx(
                  'border-transparent bg-surface-raised shadow-control hover:bg-surface-chip-hover hover:shadow-raised',
                  PRIORITY_TINT[issue.priority],
                )),
      )}
    >
      {marked && !drag && (
        // A marked card (bulk edit, #453) says so by more than a tint: a 2 px `accent/focus` bar on its left edge.
        <span
          aria-hidden
          data-marked-bar=""
          className="pointer-events-none absolute inset-y-8 left-4 w-2 rounded-full bg-accent-focus forced-colors:bg-[Highlight]"
        />
      )}
      {/* The ghost keeps the card's size and nothing else: hidden, it is not read and not focusable either. */}
      <div className={cx('flex flex-col gap-8', drag === 'ghost' && 'invisible')}>
        <Link
          // The browser's own link drag would take the gesture from the board's drag (#192).
          draggable={false}
          // The card is the board's one tab stop (`useSelection`), and `Enter` on it opens the link.
          tabIndex={-1}
          href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
          className="line-clamp-2 break-words text-body-medium text-text-primary outline-none after:absolute after:inset-0 after:content-['']"
        >
          {issue.title}
        </Link>
        <CardDetails issue={issue} properties={properties} />
        {properties.labels && <CardLabels issueId={issueId} />}
        <div className="mt-4 flex h-18 items-center gap-8">
          {properties.priority && <PriorityIcon priority={issue.priority} className="shrink-0" />}
          {properties.status && <IssueStatusIcon issue={issue} />}
          <span className="min-w-0 flex-1 truncate text-small text-text-tertiary tabular-nums">
            {properties.id && key}
          </span>
          {blocked && <BlockedMark />}
          {properties.assignee && assignee && <Avatar name={personLabel(assignee)} userId={assignee.id} size={18} />}
        </div>
      </div>
      {selected && onPicker && (
        <CardPickers
          issueId={issueId}
          itemKey={itemKey}
          picker={picker}
          onPicker={onPicker}
          card={card}
          targets={targets}
        />
      )}
    </div>
  );
});
