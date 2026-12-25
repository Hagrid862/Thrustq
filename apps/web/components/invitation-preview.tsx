import { avatarColors } from '../lib/avatar';
import { cx } from '../lib/cx';
import { Avatar } from './avatar';

/** Sample teammates: a picture of a workspace, not data. */
const people = ['Ana Kowalska', 'Ben Lee', 'Chen Wei'];

type Props = {
  /** The workspace being joined, once the invitation is known; a sample name until then. */
  workspaceName?: string;
  className?: string;
};

/**
 * `auth/brand-panel` `Preview=invitation`: the workspace card (the workspace's initial, its name, stacked `avatar`s).
 * The member count of the Figma card is left out, because the lookup doesn't give one (and must not: it is public).
 * Decorative like the product preview, so hidden from screen readers; the details card says it all.
 */
export function InvitationPreview({ workspaceName = 'Acme', className }: Props) {
  const initial = Array.from(workspaceName.trim())[0]?.toUpperCase() ?? '';
  return (
    <div
      aria-hidden
      className={cx(
        'flex w-284 max-w-full flex-col gap-16 rounded-12 border border-transparent bg-surface-raised p-16 shadow-card',
        className,
      )}
    >
      <div className="flex items-center gap-12">
        <span className="flex size-40 shrink-0 items-center justify-center rounded-12 bg-surface-selected text-section text-accent-text">
          {initial}
        </span>
        <span className="min-w-0 truncate text-section text-text-primary">{workspaceName}</span>
      </div>
      <div className="flex -space-x-2">
        {people.map((name, index) => (
          <Avatar
            key={name}
            name={name}
            userId={name}
            color={avatarColors[index * 4] ?? '01'}
            size={20}
            className="outline-2 outline-surface-raised outline-solid"
          />
        ))}
      </div>
    </div>
  );
}
