import { IconCalendar, IconMessage, IconSubtask } from '@tabler/icons-react';
import type { IssuePriority } from '@thrustq/shared';
import type { AvatarColor } from '../lib/avatar';
import { cx } from '../lib/cx';
import { Avatar } from './avatar';
import { CardDetail } from './card-detail';
import { LabelChip, type LabelColor } from './label-chip';
import { PriorityIcon } from './priority-icon';
import { PRIORITY_TINT } from './priority-wash';
import { ShortcutKeys } from './shortcut-keys';

type Card = {
  id: string;
  title: string;
  priority: IssuePriority;
  person: { name: string; color: AvatarColor };
  /** The `details` row: what a card shows when the issue has a due date, sub-issues or comments. */
  details: { due?: string; subIssues?: string; comments?: string };
  label: { name: string; color: LabelColor };
  state: 'default' | 'selected' | 'dragging';
};

/** Sample issues: a picture of the product, not data. */
const cards: Card[] = [
  {
    id: 'WEB-41',
    title: 'Keep the draft when the tab closes',
    priority: 'medium',
    person: { name: 'Ana Kowalska', color: '01' },
    details: { due: 'Dec 12', subIssues: '2/5', comments: '3' },
    label: { name: 'Editor', color: 'purple' },
    state: 'default',
  },
  {
    id: 'WEB-42',
    title: 'Fix sign-in on slow connections',
    priority: 'high',
    person: { name: 'Ben Lee', color: '02' },
    details: { subIssues: '1/2', comments: '4' },
    label: { name: 'Bug', color: 'red' },
    state: 'selected',
  },
  {
    id: 'WEB-43',
    title: 'Show the sync state in the sidebar',
    priority: 'low',
    person: { name: 'Ana Kowalska', color: '01' },
    details: { due: 'Dec 20', comments: '1' },
    label: { name: 'Sync', color: 'blue' },
    state: 'dragging',
  },
];

/** The `board/card` states the preview shows (components.md, `board/card`). */
const looks: Record<Card['state'], string> = {
  default: 'border-transparent bg-surface-raised shadow-control',
  selected:
    'border-transparent bg-surface-selected shadow-control outline-1 outline-accent-focus -outline-offset-1 outline-solid',
  dragging: 'translate-x-24 border-transparent bg-surface-overlay shadow-overlay',
};

/**
 * `auth/brand-panel` `Preview=product`: three `board/card`s (default, selected, dragging), each with the `details` row, and a `kbd` hint. A picture
 * of the product, so it is hidden from screen readers; the panel's headline and body say what it shows.
 */
export function AuthProductPreview({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cx('flex w-284 max-w-full flex-col gap-8', className)}>
      {cards.map((card) => (
        <div
          key={card.id}
          data-card
          className={cx(
            'flex flex-col gap-8 rounded-12 border bg-origin-border p-16',
            looks[card.state],
            card.state === 'default' && PRIORITY_TINT[card.priority],
          )}
        >
          <p className="text-body-medium text-text-primary">{card.title}</p>
          <div className="flex h-16 items-center gap-12 overflow-hidden">
            {card.details.due && <CardDetail icon={IconCalendar} text={card.details.due} reading="Due date" />}
            {card.details.subIssues && (
              <CardDetail icon={IconSubtask} text={card.details.subIssues} reading="Sub-issues" />
            )}
            {card.details.comments && <CardDetail icon={IconMessage} text={card.details.comments} reading="Comments" />}
          </div>
          <div className="flex h-20 *:border-transparent! *:bg-text-primary/7">
            <LabelChip color={card.label.color}>{card.label.name}</LabelChip>
          </div>
          <div className="mt-4 flex h-18 items-center gap-8">
            <PriorityIcon priority={card.priority} className="shrink-0" />
            <span className="min-w-0 flex-1 text-small text-text-tertiary tabular-nums">{card.id}</span>
            <Avatar name={card.person.name} userId={card.person.name} color={card.person.color} size={18} />
          </div>
        </div>
      ))}
      <p className="flex items-center gap-6 self-end text-small text-text-tertiary">
        <ShortcutKeys shortcut="board.right" aria-hidden /> to move to the next status
      </p>
    </div>
  );
}
