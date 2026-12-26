import { cx } from '../lib/cx';
import { Avatar } from './avatar';

type Props = {
  /** The workspace being joined, once the invitation is known. */
  workspaceName?: string;
  /** Picks the colour of its mark, the one the sidebar gives it. */
  workspaceSlug?: string;
  className?: string;
};

/**
 * `auth/brand-panel` `Preview=invitation`: the workspace's card, with its mark as the sidebar draws it and its name.
 * The lookup is public and gives no members, so none are drawn: invented faces would read as colleagues. Nothing shows
 * until the invitation is known. Decorative, so hidden from screen readers; the details card says it all.
 */
export function InvitationPreview({ workspaceName, workspaceSlug, className }: Props) {
  if (!workspaceName) return null;
  return (
    <div
      aria-hidden
      className={cx(
        'flex w-284 max-w-full flex-col items-center gap-16 rounded-12 border border-transparent bg-surface-raised p-24 shadow-card',
        className,
      )}
    >
      <Avatar name={workspaceName} userId={workspaceSlug ?? workspaceName} size={64} />
      <span className="max-w-full truncate text-section text-text-primary">{workspaceName}</span>
    </div>
  );
}
