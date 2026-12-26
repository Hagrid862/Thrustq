'use client';

import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useShortcutHint } from '../lib/shortcuts/hooks';

type Props = { shortcut: ShortcutId; className?: string };

/**
 * The plain-text hint after a labeled button's text (components.md: not the boxed `kbd`, to keep 28 px).
 * Decorative: the button carries `aria-keyshortcuts` (accessibility.md, "Buttons"). The text is drawn by a pseudo-element
 * from `data-shortcut-hint`, with an empty text alternative (`/ ""`), so it is not in the button's text content or its
 * accessible name: the visible label stays the start of the name (WCAG 2.5.3, Label in Name).
 */
export function ShortcutHint({ shortcut, className }: Props) {
  const { text } = useShortcutHint(shortcut);
  if (!text) return null;
  return (
    <span
      aria-hidden
      data-shortcut-hint={text}
      className={cx(
        'after:content-[attr(data-shortcut-hint)_/_""] max-md:hidden pointer-coarse:hidden',
        // A compact header (`ShellHeader`) shows its buttons as icons below `xl`.
        'max-xl:in-data-compact:hidden',
        className,
      )}
    />
  );
}
