import { IconBan } from '@tabler/icons-react';
import { Icon } from './icon';

/** What the icon is called, and what a row's name says when it has one. */
export const BLOCKED_TEXT = 'Blocked by an open issue';

/**
 * The small "blocked" icon of a list row or a board card (P15): the issue has a blocker that is not Done or Canceled.
 * 14 px, `text/secondary`, with an accessible name, because the icon is the only thing that says so (there is no new
 * colour: the shape carries it, as for status and priority). The row's own name says "blocked" too (the keyboard
 * selection reads that one).
 */
export function BlockedMark() {
  return (
    <span role="img" aria-label={BLOCKED_TEXT} className="inline-flex shrink-0 items-center text-text-secondary">
      <Icon as={IconBan} size={14} />
    </span>
  );
}
