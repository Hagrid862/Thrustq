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
export type TextInputType = 'text' | 'search' | 'email' | 'password' | 'url' | 'tel' | 'date';

/**
 * The edge and fill of every text control: 1 px `border/input` on `surface/raised`. Hover strengthens
 * the edge to `text/tertiary` (the fill never changes), error is a `danger/text` edge, disabled a
 * `border/default` edge. Shared with `Textarea`.
 */
export const textControlEdge =
  'rounded-8 border border-border-input bg-surface-raised text-body text-text-primary transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)';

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
 * `input` (components.md, #34): 32 px (44 on phone), fills its container (set the width with `className`).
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
        'group flex h-input min-w-0 items-center gap-8 px-8 max-md:h-44',
        textControlEdge,
        'not-has-disabled:not-has-aria-invalid:hover:border-text-tertiary',
        'has-aria-invalid:border-danger-text',
        'has-disabled:border-border-default has-disabled:text-text-disabled',
        // The box draws the focus ring, 2 px outside, so it goes around the icon too.
        'has-focus-visible:outline-2 has-focus-visible:outline-accent-focus has-focus-visible:outline-offset-2 has-focus-visible:outline-solid',
        className,
      )}
    >
      {leading && <Icon as={leading} className="shrink-0 text-text-secondary group-has-disabled:text-text-disabled" />}
      <input
        type={type}
        placeholder={search ? (placeholder ?? 'Search issues…') : placeholder}
        aria-keyshortcuts={aria}
        className={cx(
          'peer h-full min-w-0 flex-1 bg-transparent placeholder:text-text-tertiary focus-visible:outline-none disabled:placeholder:text-text-disabled',
          '[&::-webkit-search-cancel-button]:appearance-none',
          // The date field's own calendar button: the app's ring, not the browser's.
          '[&::-webkit-calendar-picker-indicator:focus-visible]:outline-2 [&::-webkit-calendar-picker-indicator:focus-visible]:outline-accent-focus [&::-webkit-calendar-picker-indicator:focus-visible]:outline-solid',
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
