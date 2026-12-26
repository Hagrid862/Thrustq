import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { ComponentPropsWithRef, MouseEvent, ReactNode } from 'react';
import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { Icon } from './icon';
import { ShortcutButton } from './shortcut-button';
import { ShortcutHint } from './shortcut-hint';

/** Figma `button` `Type`, without the icon-only types (those are `IconButton`). */
export type ButtonVariant = 'primary' | 'secondary' | 'text' | 'danger' | 'danger-text';
/** Figma `Size`: 28 px (`size/button`) or 24 px (`size/button-sm`); a text button on a phone is at least 36 px. */
export type ButtonSize = 'default' | 'small';

/** Shared by `Button` and `IconButton`: shape, hover motion (0 ms in, 120 ms out) and disabled handling. */
export const buttonBase =
  'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-8 text-body-medium transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)';

/**
 * A filled button that can't be used keeps its shape and a readable label: a chip fill inside a `border/strong` edge,
 * no shadow, the words in `text/tertiary`.
 */
const disabledFill = 'border border-border-strong bg-surface-chip text-text-tertiary';

/** Fills and label colors per variant, enabled and disabled. */
export const buttonTones = {
  primary: {
    enabled: 'bg-accent-button text-accent-on-button hover:bg-accent-button-hover active:bg-accent-button-pressed',
    disabled: disabledFill,
  },
  secondary: {
    enabled:
      'border border-transparent bg-surface-control text-text-primary shadow-control hover:bg-surface-control-hover active:bg-surface-control-hover active:shadow-none',
    disabled: disabledFill,
  },
  text: {
    enabled: 'text-text-secondary hover:bg-surface-hover active:bg-surface-overlay-pressed',
    disabled: 'text-text-disabled',
  },
  danger: {
    enabled: 'bg-danger-button text-danger-on-button hover:bg-danger-button-hover active:bg-danger-button-pressed',
    disabled: disabledFill,
  },
  'danger-text': {
    enabled: 'text-danger-text hover:bg-surface-hover active:bg-surface-overlay-pressed',
    disabled: 'text-text-disabled',
  },
} as const satisfies Record<ButtonVariant, { enabled: string; disabled: string }>;

/** The plain-text shortcut hint after the label: tertiary, secondary while pressed, the label color on filled buttons. */
const shortcutTones: Record<ButtonVariant, string> = {
  primary: 'text-accent-on-button',
  secondary: 'text-text-tertiary group-active:text-text-secondary',
  text: 'text-text-tertiary group-active:text-text-secondary',
  danger: 'text-danger-on-button',
  'danger-text': 'text-text-tertiary group-active:text-text-secondary',
};

/** On secondary and text buttons the icon is `text/secondary`; elsewhere it follows the label. */
const iconTones: Partial<Record<ButtonVariant, string>> = {
  secondary: 'text-text-secondary',
  text: 'text-text-secondary',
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
  const tone = buttonTones[variant];
  // With a shortcut, the button that leaves it out of `aria-keyshortcuts` when single keys are off.
  const Element = (shortcut ? ShortcutButton : 'button') as 'button';

  return (
    <Element
      {...props}
      {...(shortcut ? { shortcut } : {})}
      aria-keyshortcuts={keyShortcuts}
      className={cx(
        'group touch-target',
        buttonBase,
        // Figma pads the variants 8 / 10 and 6 / 8 whether or not the leading icon is shown.
        // A text button on a phone is at least 36 px tall.
        size === 'default' ? 'h-button gap-6 pr-10 pl-8' : 'h-button-sm gap-4 pr-8 pl-6',
        'max-md:min-h-36',
        inert ? tone.disabled : tone.enabled,
        className,
      )}
      {...rest}
    >
      {icon && <Icon as={icon} className={inert ? undefined : iconTones[variant]} />}
      {children}
      {shortcut && (
        <ShortcutHint
          shortcut={shortcut}
          className={cx('text-small', inert ? 'text-text-tertiary' : shortcutTones[variant])}
        />
      )}
    </Element>
  );
}
