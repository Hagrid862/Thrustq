import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';
import { type ButtonSize, buttonBase, buttonTones, inertProps } from './button';
import { Icon } from './icon';

/** Figma `button` `Type=icon-only` (`default`) or `Type=icon-primary` (`primary`, the sidebar Create issue). */
export type IconButtonVariant = 'default' | 'primary';

type Props = Omit<ComponentPropsWithRef<'button'>, 'children' | 'aria-label'> & {
  icon: TablerIcon;
  /** The accessible name, the action ("More", "Create issue"). Required: the button has no visible text. */
  label: string;
  variant?: IconButtonVariant;
  size?: ButtonSize;
};

/**
 * A square icon-only `button`, 28 or 24 px. Every icon-only button also gets a tooltip with the
 * label and shortcut ("Create issue `C`"); pass the shortcut as `aria-keyshortcuts`.
 */
export function IconButton({
  icon,
  label,
  variant = 'default',
  size = 'default',
  className,
  type,
  disabled,
  onClick,
  'aria-disabled': ariaDisabled,
  ...rest
}: Props) {
  const { inert, props } = inertProps({ disabled, type, onClick, 'aria-disabled': ariaDisabled });
  const tone = buttonTones[variant === 'primary' ? 'primary' : 'text'];

  return (
    <button
      {...props}
      aria-label={label}
      className={cx(
        buttonBase,
        size === 'default' ? 'size-button' : 'size-button-sm',
        inert ? tone.disabled : tone.enabled,
        className,
      )}
      {...rest}
    >
      <Icon as={icon} />
    </button>
  );
}
