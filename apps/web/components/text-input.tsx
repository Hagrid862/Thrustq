'use client';

import { type FieldSize, PasswordInput, SearchInput, TextField, type TextFieldProps } from '@lurtia/lurt';
import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useShortcutHint } from '../lib/shortcuts/hooks';
import { useFieldControl } from './field';
import { Icon } from './icon';

/** A date or a time has a field of its own: `DateInput`, Lurt's `TimeField`. */
export type TextInputType = 'text' | 'search' | 'email' | 'url' | 'tel' | 'password';

/** `aria-invalid` as the attribute Lurt's edge reads. */
export const isInvalid = (value: ComponentPropsWithRef<'input'>['aria-invalid']) =>
  value !== undefined && value !== false && value !== 'false';

type Props = Omit<
  TextFieldProps,
  'type' | 'size' | 'leadingIcon' | 'trailingIcon' | 'label' | 'helper' | 'error' | 'loading' | 'loadingLabel'
> & {
  type?: TextInputType;
  /** 40 px; `lg` (48 px, 16 px text, so a phone does not zoom) on the pages outside the shell. */
  size?: FieldSize;
  /** A decorative icon before the text. Search always shows a magnifier. */
  icon?: TablerIcon;
  /**
   * The registry shortcut that focuses a search field from anywhere (`search`, "/"), shown as a keycap while the field
   * is empty. Exposed as `aria-keyshortcuts`; the key handler belongs to the screen.
   */
  shortcut?: ShortcutId;
};

/**
 * One line of text: Lurt's `TextField`, its `SearchInput` (with a button that clears it, as `Escape` does) for
 * `type="search"`, and its `PasswordInput` (with a button that shows the text) for `type="password"`. Label it with `Field`, or with `aria-label` when there is no visible label. Native attributes and
 * `ref` go to the `<input>`, `className` (layout only) to the box around it.
 */
export function TextInput({ type = 'text', size = 'md', icon, shortcut, className, placeholder, ...rest }: Props) {
  const input = useFieldControl(rest);
  const { aria, text, spoken } = useShortcutHint(shortcut);
  const invalid = isInvalid(input['aria-invalid']) ? '' : undefined;

  if (type === 'search') {
    return (
      <SearchInput
        size={size}
        placeholder={placeholder ?? 'Search issues…'}
        shortcut={shortcut ? text : undefined}
        shortcutLabel={shortcut ? spoken : undefined}
        aria-keyshortcuts={aria}
        data-invalid={invalid}
        // A phone has no keys to show.
        className={cx('max-md:[&_kbd]:hidden', className)}
        {...input}
      />
    );
  }
  if (type === 'password') {
    return (
      <PasswordInput
        size={size}
        placeholder={placeholder}
        lockIcon={false}
        data-invalid={invalid}
        className={className}
        {...input}
      />
    );
  }
  return (
    <TextField
      type={type}
      size={size}
      placeholder={placeholder}
      leadingIcon={icon && <Icon as={icon} />}
      data-invalid={invalid}
      className={className}
      {...input}
    />
  );
}
