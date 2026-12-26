import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { type ButtonSize, buttonBase, buttonTones, inertProps } from './button';
import { Icon } from './icon';
import { ShortcutButton } from './shortcut-button';
import { Tooltip } from './tooltip';

/** Figma `button` `Type=icon-only` (`default`) or `Type=icon-primary` (`primary`, the sidebar Create issue). */
export type IconButtonVariant = 'default' | 'primary';

/** The accent is on the icon, not the fill: a raised neutral button that reads as the chrome's main action. */
const raisedTone = {
  // The hover tint is laid over the raised fill, not put in its place, so it shows on the canvas too.
  enabled:
    'border border-transparent bg-surface-raised text-accent-text shadow-control hover:bg-linear-to-r hover:from-surface-control-hover hover:to-surface-control-hover active:bg-surface-overlay-pressed active:bg-none',
  disabled: buttonTones.primary.disabled,
};

type Props = Omit<ComponentPropsWithRef<'button'>, 'children' | 'aria-label'> & {
  icon: TablerIcon;
  /** The accessible name and the tooltip, the action ("More", "Create issue"). Required: the button has no visible text. */
  label: string;
  /** The action's shortcut in the registry: a keycap in the tooltip ("Create issue `C`") and `aria-keyshortcuts`. */
  shortcut?: ShortcutId;
  /** Replaces the label in the tooltip, e.g. why it's `aria-disabled` ("Needs a connection"). */
  tooltip?: string;
  variant?: IconButtonVariant;
  size?: ButtonSize;
  /** No tooltip of its own, only the browser's `title`: for a button drawn thousands of times (#610). */
  plain?: boolean;
};

/**
 * A square icon-only `button`, 28 or 24 px (at least 32 on a phone), with a tooltip of its label and shortcut
 * ("Create issue `C`", components.md and accessibility.md: every icon-only button has one).
 * A `disabled` button gets no tooltip (it can't be hovered or focused); use `aria-disabled` with a
 * `tooltip` that gives the reason.
 */
export function IconButton({
  icon,
  label,
  shortcut,
  tooltip,
  variant = 'default',
  size = 'default',
  plain = false,
  className,
  type,
  disabled,
  onClick,
  'aria-disabled': ariaDisabled,
  'aria-keyshortcuts': keyShortcuts,
  ...rest
}: Props) {
  const { inert, props } = inertProps({ disabled, type, onClick, 'aria-disabled': ariaDisabled });
  const tone = variant === 'primary' ? raisedTone : buttonTones.text;
  // With a shortcut, the button that leaves it out of `aria-keyshortcuts` when single keys are off.
  const Trigger = (shortcut ? ShortcutButton : 'button') as 'button';

  const button = (
    <Trigger
      {...props}
      {...(shortcut ? { shortcut } : {})}
      title={plain ? (tooltip ?? label) : undefined}
      aria-label={label}
      aria-keyshortcuts={keyShortcuts}
      className={cx(
        'touch-target',
        buttonBase,
        size === 'default' ? 'size-button' : 'size-button-sm',
        // On a phone every icon button looks at least 32 px, inside its 44 px hit area.
        'max-md:min-h-32 max-md:min-w-32',
        inert ? tone.disabled : tone.enabled,
        className,
      )}
      {...rest}
    >
      <Icon as={icon} />
    </Trigger>
  );

  if (plain) return button;
  return (
    <Tooltip label={tooltip ?? label} shortcut={shortcut}>
      {button}
    </Tooltip>
  );
}
