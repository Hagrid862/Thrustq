import { buttonVariants, cn, iconButtonVariants, type ButtonVariant as LurtVariant } from '@lurtia/lurt';
import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { ComponentPropsWithRef, MouseEvent, ReactNode } from 'react';
import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { Icon } from './icon';
import { ShortcutButton } from './shortcut-button';
import { ShortcutHint } from './shortcut-hint';

/** What the button is for. Each is drawn as a Lurt variant (`look` below). */
export type ButtonVariant = 'primary' | 'secondary' | 'text' | 'danger' | 'danger-text';
/** 32 px (`size/button`), 28 px (`size/button-sm`) or 48 px on the pages outside the shell: Lurt's `sm`, `xs`, `lg`. */
export type ButtonSize = 'default' | 'small' | 'large';

const look = {
  primary: 'primary',
  secondary: 'secondary',
  text: 'ghost-neutral',
  danger: 'danger',
  'danger-text': 'ghost-danger',
} as const satisfies Record<ButtonVariant, LurtVariant>;
const sizes = { default: 'sm', small: 'xs', large: 'lg' } as const;

/**
 * The classes of a labeled button, for a link that should look like one. The button's own disabled look follows
 * `data-disabled`. Lurt's plain class functions, so server components can use them too.
 */
export const buttonClass = (variant: ButtonVariant = 'secondary', size: ButtonSize = 'default') =>
  buttonVariants({ variant: look[variant], size: sizes[size] });

/** The classes of a round icon-only button. */
export const iconButtonClass = (variant: ButtonVariant = 'text', size: ButtonSize = 'default') =>
  iconButtonVariants({ variant: look[variant], size: sizes[size] });

/** The plain-text shortcut hint after the label: tertiary, the label color on filled buttons. */
const shortcutTones: Record<ButtonVariant, string> = {
  primary: 'text-on-accent',
  secondary: 'text-text-tertiary',
  text: 'text-text-tertiary',
  danger: 'text-on-danger',
  'danger-text': 'text-text-tertiary',
};

/** On a secondary button the icon is quieter than the label; elsewhere it follows the label. */
const iconTones: Partial<Record<ButtonVariant, string>> = {
  secondary: 'text-text-muted',
};

/**
 * `disabled` takes the button out of the tab order. `aria-disabled` keeps it focusable (for a tooltip
 * that explains why, e.g. offline): it swallows clicks, so neither its `onClick` nor a clickable ancestor gets them,
 * and can't submit a form.
 * No `'use client'`: without an `onClick` this renders in server components too (icons can't cross that boundary).
 * There it can't swallow clicks; inside a clickable ancestor, pass an `onClick`.
 */
export function inertProps({
  disabled,
  type,
  onClick,
  'aria-disabled': ariaDisabled,
}: Pick<ComponentPropsWithRef<'button'>, 'disabled' | 'type' | 'onClick' | 'aria-disabled'>) {
  const inert = Boolean(disabled) || ariaDisabled === true || ariaDisabled === 'true';
  return {
    inert,
    props: {
      disabled,
      'aria-disabled': ariaDisabled,
      // What Lurt's classes read for the disabled look.
      'data-disabled': inert ? '' : undefined,
      type: inert ? 'button' : (type ?? 'button'),
      onClick:
        onClick &&
        ((event: MouseEvent<HTMLButtonElement>) => {
          if (!inert) return onClick(event);
          event.preventDefault();
          event.stopPropagation();
        }),
    } as const,
  };
}

type Props = Omit<ComponentPropsWithRef<'button'>, 'children'> & {
  /** The label: a verb-first action ("Create issue"). */
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Leading icon, 16 px. */
  icon?: TablerIcon;
  /**
   * The action's shortcut in the registry, shown after the label ("C"). Hidden from screen readers and
   * exposed as `aria-keyshortcuts` instead.
   */
  shortcut?: ShortcutId;
};

/** The labeled `button` (components.md, #33). At most one primary button per view. */
export function Button({
  children,
  variant = 'secondary',
  size = 'default',
  icon,
  shortcut,
  className,
  type,
  disabled,
  onClick,
  'aria-disabled': ariaDisabled,
  'aria-keyshortcuts': keyShortcuts,
  ...rest
}: Props) {
  const { inert, props } = inertProps({ disabled, type, onClick, 'aria-disabled': ariaDisabled });
  // With a shortcut, the button that leaves it out of `aria-keyshortcuts` when single keys are off.
  const Element = (shortcut ? ShortcutButton : 'button') as 'button';

  return (
    <Element
      {...props}
      {...(shortcut ? { shortcut } : {})}
      aria-keyshortcuts={keyShortcuts}
      // `cn`, so a `className` wins over the look it overlaps (`absolute` over the button's own `relative`).
      className={cn('group', buttonClass(variant, size), className)}
      {...rest}
    >
      {icon && <Icon as={icon} className={inert ? undefined : iconTones[variant]} />}
      {children}
      {shortcut && (
        <ShortcutHint
          shortcut={shortcut}
          className={cx('text-small @max-[56rem]/header:hidden', inert ? 'text-text-disabled' : shortcutTones[variant])}
        />
      )}
    </Element>
  );
}
