import { IconCalendar, IconMessage, IconSubtask } from '@tabler/icons-react';
import type { IssuePriority } from '@thrustq/shared';
import type { AvatarColor } from '../lib/avatar';
import { cx } from '../lib/cx';
import { Avatar } from './avatar';
import { CardDetail } from './card-detail';
import { LabelChip, type LabelColor } from './label-chip';
import { PriorityIcon } from './priority-icon';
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

/** When each card comes in; the first one is also the one a lower window leaves out. */
const arrivals = ['[@media(height<52rem)]:hidden', 'delay-75', 'delay-150'];

/** The `board/card` states the preview shows (components.md, `board/card`). */
const looks: Record<Card['state'], string> = {
  default: 'bg-surface-panel shadow-soft-2',
  // Its darker fill takes the stronger of the two quiet text colours.
  selected: 'bg-accent-soft-hover shadow-soft-2 [&_.text-text-tertiary]:text-text-secondary',
  dragging: 'translate-x-6 rotate-2 bg-surface-panel shadow-soft-5',
};

/**
 * `auth/brand-panel` `Preview=product`: three `board/card`s (default, selected, dragging), each with the `details` row,
 * and a `kbd` hint. They come in one after another. A picture of the product, so it is hidden from screen readers; the
 * panel's headline and body say what it shows. A lower window drops the first card, a short one the preview.
 */
export function AuthProductPreview({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cx('flex w-71 max-w-full flex-col gap-2 [@media(height<42rem)]:hidden', className)}>
      {cards.map((card, index) => (
        <div
          key={card.id}
          className={cx(
            'flex flex-col gap-2 rounded-lg p-4 forced-colors:border',
            'transition-[opacity,translate] duration-(--lurt-duration-slower) ease-(--lurt-ease-enter) starting:opacity-0 starting:translate-y-3',
            arrivals[index],
            looks[card.state],
          )}
        >
          <div className="flex items-center gap-2">
            <PriorityIcon priority={card.priority} />
            <span className="text-small text-text-tertiary">{card.id}</span>
            <Avatar name={card.person.name} userId={card.person.name} color={card.person.color} className="ml-auto" />
          </div>
          <p className="text-body text-text-primary">{card.title}</p>
          <div className="flex h-4 items-center gap-3 overflow-hidden">
            {card.details.due && <CardDetail icon={IconCalendar} text={card.details.due} reading="Due date" />}
            {card.details.subIssues && (
              <CardDetail icon={IconSubtask} text={card.details.subIssues} reading="Sub-issues" />
            )}
            {card.details.comments && <CardDetail icon={IconMessage} text={card.details.comments} reading="Comments" />}
          </div>
          <div className="flex">
            <LabelChip color={card.label.color}>{card.label.name}</LabelChip>
          </div>
        </div>
      ))}
      <p className="flex items-center gap-1.5 self-end text-small text-text-tertiary">
        <ShortcutKeys shortcut="board.right" aria-hidden /> to move to the next status
      </p>
    </div>
  );
}
