import { cx } from '../lib/cx';
import { AuthProductPreview } from './auth-product-preview';
import { Avatar } from './avatar';

type Props = {
  /** The workspace being joined, once the invitation is known. */
  workspaceName?: string;
  /** Picks the colour of its mark, the one the sidebar gives it. */
  workspaceSlug?: string;
  className?: string;
};

/**
 * `auth/brand-panel` `Preview=invitation`: the product preview of the sign-in screen, under the workspace's mark as the
 * sidebar draws it and its name, so the two screens are composed alike. The lookup is public and gives no members, so
 * none are drawn: invented faces would read as colleagues. The workspace shows once the invitation is known. Decorative,
 * so hidden from screen readers; the details card says it all.
 */
export function InvitationPreview({ workspaceName, workspaceSlug, className }: Props) {
  return (
    <div aria-hidden className={cx('flex w-284 max-w-full flex-col gap-16', className)}>
      {workspaceName && (
        <div className="flex items-center gap-12 rounded-12 border border-transparent bg-surface-raised p-16 shadow-card">
          <Avatar name={workspaceName} userId={workspaceSlug ?? workspaceName} size={20} />
          <span className="min-w-0 truncate text-section text-text-primary">{workspaceName}</span>
        </div>
      )}
      <AuthProductPreview />
    </div>
  );
}
