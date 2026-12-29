'use client';

import { IconSearch, type Icon as TablerIcon } from '@tabler/icons-react';
import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useShortcutHint } from '../lib/shortcuts/hooks';
import { useFieldControl } from './field';
import { Icon } from './icon';
import { ShortcutKeys } from './shortcut-keys';

/** Figma `input` `Type=search` is `type="search"`; the other text-like native types draw like `Type=text`. */
export type TextInputType = 'text' | 'search' | 'email' | 'password' | 'url' | 'tel' | 'date' | 'time';

/**
 * The edge and fill of every text control, Lurt's `field-border`: 1 px at rest, 2 px in the accent with focus, red with
 * an error (`data-invalid` on the control), a grey fill when disabled. Only colors change, so nothing shifts. The shape
 * is the control's own: a pill, or `rounded-control-lg` for several lines. A native `select` says its focus itself.
 */
export const textControlEdge =
  'field-border motion-state text-body-md text-text-primary disabled:cursor-not-allowed disabled:text-text-disabled [&:is(select)]:focus-visible:border-accent-button [&:is(select)]:focus-visible:outline-accent-button';

/** A field on the pages outside the shell: 48 px (`min-h`, so it wins over `h-input`) and 16 px text, so a phone does not zoom. */
export const authFieldClass = 'min-h-12 pointer-coarse:min-h-12 [&_input]:text-body-lg';

/** `aria-invalid` as the attribute Lurt's edge reads. */
export const isInvalid = (value: ComponentPropsWithRef<'input'>['aria-invalid']) =>
  value !== undefined && value !== false && value !== 'false';

type Props = Omit<ComponentPropsWithRef<'input'>, 'type' | 'size'> & {
  type?: TextInputType;
  /** Figma `Leading icon`, 16 px in `text/secondary`. Search always shows `icon/search`. */
  icon?: TablerIcon;
  /**
   * Figma `Shortcut`: the registry shortcut that focuses the input from anywhere (`search`, "/"), shown as a
   * keycap while the input is empty and unfocused. It needs a placeholder to tell "empty".
   * Exposed as `aria-keyshortcuts`; the key handler belongs to the screen.
   */
  shortcut?: ShortcutId;
};

/**
 * `input` (components.md, #34): 40 px, fills its container (set the width with `className`).
 * Label it with `Field`, or with `aria-label` when there is no visible label (the search input).
 * Native attributes and `ref` go to the `<input>`, `className` (layout only) to the box around it.
 */
export function TextInput({ type = 'text', icon, shortcut, className, placeholder, ...rest }: Props) {
  const input = useFieldControl(rest);
  const { aria } = useShortcutHint(shortcut);
  const search = type === 'search';
  const leading = search ? IconSearch : icon;

  return (
    <span
      className={cx(
        'group flex h-input min-w-0 items-center gap-2 rounded-control px-4 pointer-coarse:min-h-11',
        textControlEdge,
        'has-disabled:text-text-disabled',
        className,
      )}
    >
      {leading && <Icon as={leading} className="shrink-0 text-text-secondary group-has-disabled:text-text-disabled" />}
      <input
        type={type}
        data-invalid={isInvalid(input['aria-invalid']) ? '' : undefined}
        placeholder={search ? (placeholder ?? 'Search issues…') : placeholder}
        aria-keyshortcuts={aria}
        className={cx(
          'peer h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-text-tertiary disabled:placeholder:text-text-disabled',
          '[&::-webkit-search-cancel-button]:appearance-none',
        )}
        {...input}
      />
      {shortcut && (
        <ShortcutKeys
          shortcut={shortcut}
          aria-hidden
          className="hidden peer-placeholder-shown:peer-enabled:peer-not-focus:inline-flex"
        />
      )}
    </span>
  );
}
