import { IconAlertTriangle, IconCheck } from '@tabler/icons-react';
import { cx } from '../lib/cx';
import type { ToastAction, ToastKind } from '../lib/toast';
import { Button } from './button';
import { Icon } from './icon';

type Props = {
  /** What happened, in one sentence. A rollback names the issue and the reason. */
  text: string;
  kind?: ToastKind;
  /** With it, this is the Figma `Kind=action` toast. */
  action?: ToastAction;
  className?: string;
};

/**
 * How one `toast` looks (components.md, #36). To raise one, call `toast()` from `lib/toast`;
 * `ToastViewport` does the position, timing and screen-reader announcement.
 */
export function Toast({ text, kind = 'message', action, className }: Props) {
  return (
    <div
      className={cx(
        'flex min-h-40 items-center gap-12 rounded-8 border border-border-strong bg-surface-overlay px-12 py-8 text-body text-text-primary shadow-overlay',
        className,
      )}
    >
      {/* No accent on the check: teal is never a status. */}
      <Icon
        as={kind === 'rollback' ? IconAlertTriangle : IconCheck}
        className={cx('shrink-0', kind === 'rollback' ? 'text-danger-text' : 'text-text-secondary')}
      />
      <p className="min-w-0 flex-1 wrap-break-word">{text}</p>
      {action && (
        <Button variant="text" size="small" onClick={action.onClick}>
          {action.label}
        </Button>
      )}
    </div>
  );
}
