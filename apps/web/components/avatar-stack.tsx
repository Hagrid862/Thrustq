import type { SyncRow } from '@thrustq/shared';
import { cx } from '../lib/cx';
import { personLabel } from '../lib/store';
import { Avatar } from './avatar';

/**
 * A few people as avatars that just overlap, so that every one can still be read, then how many more there are. Decoration beside the number or the names, which
 * the caller writes out: a screen reader skips it.
 */
export function AvatarStack({ people, max = 4 }: { people: readonly SyncRow<'user'>[]; max?: number }) {
  // "+1" would take the place of the one it stands for.
  const shown = people.length > max + 1 ? people.slice(0, max) : people;
  const more = people.length - shown.length;
  const edge = 'ring-2 ring-surface-panel';
  return (
    <span aria-hidden className="flex shrink-0 -space-x-0.5">
      {shown.map((user) => (
        <Avatar key={user.id} name={personLabel(user)} userId={user.id} size={24} className={edge} />
      ))}
      {more > 0 && (
        <span
          className={cx(
            'flex size-6 items-center justify-center rounded-full bg-neutral-soft text-micro text-text-secondary tabular-nums',
            edge,
          )}
        >
          +{more}
        </span>
      )}
    </span>
  );
}
