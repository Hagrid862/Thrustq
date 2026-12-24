import type { IconCalendar } from '@tabler/icons-react';
import { cx } from '../lib/cx';
import { Icon } from './icon';

/** `board/card` `Detail`: a 14 px icon and `type/small` text; the sentence for screen readers replaces both (accessibility.md). */
type Props = {
  icon: typeof IconCalendar;
  text: string;
  reading: string;
  /** `danger`: a due date that has passed (#702). */
  tone?: 'danger';
};

export function CardDetail({ icon, text, reading, tone }: Props) {
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center gap-4 text-small',
        tone === 'danger' ? 'text-danger-text' : 'text-text-tertiary',
      )}
    >
      <Icon as={icon} size={14} className={tone === 'danger' ? undefined : 'text-text-secondary'} />
      <span aria-hidden>{text}</span>
      <span className="sr-only">{reading}</span>
    </span>
  );
}
