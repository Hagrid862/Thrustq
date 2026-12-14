import type { IconCalendar } from '@tabler/icons-react';
import { Icon } from './icon';

/** `board/card` `Detail`: a 14 px icon and `type/small` text; the sentence for screen readers replaces both (accessibility.md). */
export function CardDetail({ icon, text, reading }: { icon: typeof IconCalendar; text: string; reading: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-4 text-small text-text-tertiary">
      <Icon as={icon} size={14} className="text-text-secondary" />
      <span aria-hidden>{text}</span>
      <span className="sr-only">{reading}</span>
    </span>
  );
}
