'use client';

import { IconChevronDown } from '@tabler/icons-react';
import type { ComponentPropsWithRef, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { inertProps } from './button';
import { useFieldControl } from './field';
import { Icon } from './icon';
import { textControlEdge } from './text-input';

/** `form` is as tall as a field (32, 44 on phone), `compact` as tall as a toolbar button (28, 36 on phone). */
export type SelectSize = 'form' | 'compact';

/**
 * The one look of "pick one value" outside property rows: the field's edge, the value centred on one line and a chevron
 * at its end. `Select` draws a native `select` with it, `SelectTrigger` the button of a picker or a menu.
 */
function selectLook(size: SelectSize) {
  return cx(
    'min-w-0 cursor-pointer items-center pl-8 text-left',
    size === 'form' ? 'h-input max-md:h-44' : 'h-button max-md:h-36',
    textControlEdge,
    'enabled:not-aria-disabled:not-aria-invalid:hover:border-text-tertiary',
    'disabled:cursor-default disabled:border-border-default disabled:text-text-disabled',
    'aria-disabled:cursor-default aria-disabled:border-border-default aria-disabled:text-text-disabled',
  );
}

type Props = Omit<ComponentPropsWithRef<'select'>, 'className' | 'size'> & {
  size?: SelectSize;
  /** Layout only, on the box around the control. */
  className?: string;
};

/** A native `select` (components.md): a real label and every browser's picker. Label it with `Field`. */
export function Select({ size = 'form', className, children, ...rest }: Props) {
  const control = useFieldControl(rest);
  return (
    <span className={cx('relative flex min-w-0', className)}>
      <select {...control} className={cx('flex w-full select-menu pr-28', selectLook(size))}>
        {children}
      </select>
      <Icon
        as={IconChevronDown}
        size={14}
        className="pointer-events-none absolute top-1/2 right-8 -translate-y-1/2 text-text-tertiary"
      />
    </span>
  );
}

type TriggerProps = ComponentPropsWithRef<'button'> & {
  size?: SelectSize;
  /** A quiet word before the value, where nothing beside the control names it ("Measure"). */
  caption?: string;
  /** The value's dot, icon or avatar. */
  leading?: ReactNode;
};

/**
 * The button of a picker or a menu that picks one value, drawn like `Select`. The value is its children. Give it an
 * accessible name that says both the setting and the value ("Parent team: Web") unless a `Field` labels it.
 */
export function SelectTrigger({
  size = 'form',
  caption,
  leading,
  className,
  children,
  type,
  disabled,
  onClick,
  'aria-disabled': ariaDisabled,
  ...rest
}: TriggerProps) {
  const control = useFieldControl({ ...rest, disabled });
  const { props } = inertProps({ disabled: control.disabled, type, onClick, 'aria-disabled': ariaDisabled });
  return (
    <button {...control} {...props} className={cx('touch-target flex gap-6 pr-8', selectLook(size), className)}>
      {leading}
      {caption && <span className="shrink-0 text-text-tertiary">{caption}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <Icon as={IconChevronDown} size={14} className="shrink-0 text-text-tertiary" />
    </button>
  );
}
