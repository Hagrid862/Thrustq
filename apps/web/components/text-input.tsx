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
 * The edge and fill of every field one types into: the white (dark: raised) `surface/field` fill, one 1 px
 * `border/input` edge all round, the 3:1 cue of the field, and the soft control shadow. The shape never changes: hover
 * strengthens the edge to `text/tertiary`, focus draws 2 px of `accent/focus` on the edge itself, an error is the same
 * in `danger/text`, disabled a `border/default` edge on a chip fill. A control that picks a value is a button instead
 * (`pickLook` in `select.tsx`).
 */
export const textControlEdge = cx(
  'rounded-8 border border-border-input bg-surface-field shadow-control text-body text-text-primary transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)',
  'focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-accent-focus focus-visible:outline-solid',
  'aria-invalid:border-danger-text aria-invalid:focus-visible:outline-danger-text',
);

/** The same for a box around a field (an icon and an input, a composer): the box draws the edge and the ring. */
export const textBoxEdge = cx(
  textControlEdge,
  'has-[input:focus-visible,textarea:focus-visible]:outline-2 has-[input:focus-visible,textarea:focus-visible]:-outline-offset-1 has-[input:focus-visible,textarea:focus-visible]:outline-accent-focus has-[input:focus-visible,textarea:focus-visible]:outline-solid',
  'has-aria-invalid:border-danger-text has-aria-invalid:has-[input:focus-visible,textarea:focus-visible]:outline-danger-text',
);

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
        // The box draws the edge and the focus ring, so they go around the icon too.
        textBoxEdge,
        'not-has-disabled:not-has-aria-invalid:hover:border-text-tertiary',
        'has-disabled:border-border-default has-disabled:bg-surface-chip has-disabled:text-text-disabled has-disabled:shadow-none',
        className,
      )}
    >
      {leading && <Icon as={leading} className="shrink-0 text-text-secondary group-has-disabled:text-text-disabled" />}
      <input
        type={type}
        // No browser suggestions or password manager over a field that is not asking for the person's own details; the
        // caller names the kind where it is one (`email`, `name`).
        autoComplete={type === 'password' ? undefined : 'off'}
        spellCheck={type === 'email' || type === 'url' ? false : undefined}
        placeholder={search ? (placeholder ?? 'Search issues…') : placeholder}
        aria-keyshortcuts={aria}
        className={cx(
          'peer h-full min-w-0 flex-1 bg-transparent placeholder:text-text-tertiary focus-visible:outline-none disabled:placeholder:text-text-disabled',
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
