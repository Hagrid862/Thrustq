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
 * `auth/brand-panel` `Preview=invitation`: the workspace card (the workspace's initial, its name, the teammates' `avatar`s).
 * The member count of the Figma card is left out, because the lookup doesn't give one (and must not: it is public).
 * Decorative like the product preview, so hidden from screen readers; the details card says it all.
 */
export function InvitationPreview({ workspaceName = 'Acme', className }: Props) {
  const initial = Array.from(workspaceName.trim())[0]?.toUpperCase() ?? '';
  return (
    <div
      aria-hidden
      className={cx(
        'flex w-71 max-w-full flex-col gap-4 rounded-lg bg-surface-panel p-5 shadow-soft-4 forced-colors:border',
        className,
      )}
    >
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-selected text-section text-accent-text">
          {initial}
        </span>
        {/* The name comes with the lookup: it fades in in place of the sample one. */}
        <span
          key={workspaceName}
          className="min-w-0 truncate text-section text-text-primary transition-opacity duration-(--lurt-duration-base) starting:opacity-0"
        >
          {workspaceName}
        </span>
      </div>
      {/* Side by side, not stacked: a face laid over the next one cuts its initials. */}
      <div className="flex gap-1">
        {people.map((name, index) => (
          <Avatar key={name} name={name} userId={name} color={avatarColors[index * 4] ?? '01'} size={20} />
        ))}
      </div>
    </div>
  );
}
