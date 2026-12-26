import { IconAlertTriangle, IconCheck, IconX } from '@tabler/icons-react';
import { useId } from 'react';
import { cx } from '../lib/cx';
import type { ToastAction, ToastKind } from '../lib/toast';
import { Button } from './button';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { levelThree } from './overlay';

type Props = {
  /** What happened, in one sentence. A rollback names the issue and the reason. */
  text: string;
  kind?: ToastKind;
  /** With it, this is the Figma `Kind=action` toast. */
  action?: ToastAction;
  /** Draws the × that closes it. */
  onDismiss?: () => void;
  className?: string;
};

/**
 * How one `toast` looks (components.md, #36). To raise one, call `toast()` from `lib/toast`;
 * `ToastViewport` does the position, timing and screen-reader announcement.
 */
export function Toast({ text, kind = 'message', action, onDismiss, className }: Props) {
  const textId = useId();
  return (
    <div
      className={cx(
        'flex min-h-40 items-center gap-12 rounded-12 px-12 py-8 text-body text-text-primary',
        levelThree,
        // The button's own padding makes its text sit as far in as the icon on the left.
        (action || onDismiss) && 'pr-8',
        className,
      )}
    >
      {/* No accent on the check: teal is never a status. */}
      <Icon
        as={kind === 'rollback' ? IconAlertTriangle : IconCheck}
        className={cx('shrink-0', kind === 'rollback' ? 'text-danger-text' : 'text-text-secondary')}
      />
      <p id={textId} className="min-w-0 flex-1 wrap-break-word">
        {text}
      </p>
      {action && (
        // "Open" alone says nothing when several toasts are showing: the sentence is its description.
        <Button variant="text" size="small" aria-describedby={textId} onClick={action.onClick}>
          {action.label}
        </Button>
      )}
      {onDismiss && (
        <IconButton icon={IconX} label="Dismiss" size="small" aria-describedby={textId} onClick={onDismiss} />
      )}
    </div>
  );
}
