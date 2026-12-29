import { cn } from '@lurtia/lurt';
import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { ComponentPropsWithRef } from 'react';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { type ButtonSize, iconButtonClass, inertProps } from './button';
import { Icon } from './icon';
import { ShortcutButton } from './shortcut-button';
import { Tooltip } from './tooltip';

/** Figma `button` `Type=icon-only` (`default`) or `Type=icon-primary` (`primary`, the sidebar Create issue). */
export type IconButtonVariant = 'default' | 'primary';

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
 * A round icon-only `button`, 32 or 28 px, with a tooltip of its label and shortcut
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
  const { props } = inertProps({ disabled, type, onClick, 'aria-disabled': ariaDisabled });
  // With a shortcut, the button that leaves it out of `aria-keyshortcuts` when single keys are off.
  const Trigger = (shortcut ? ShortcutButton : 'button') as 'button';

  const button = (
    <Trigger
      {...props}
      {...(shortcut ? { shortcut } : {})}
      title={plain ? (tooltip ?? label) : undefined}
      aria-label={label}
      aria-keyshortcuts={keyShortcuts}
      className={cn(iconButtonClass(variant === 'primary' ? 'primary' : 'text', size), className)}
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
