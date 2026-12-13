'use client';

import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useShortcutHint } from '../lib/shortcuts/hooks';

type Props = { shortcut: ShortcutId; className?: string };

/**
 * The plain-text hint after a labeled button's text (components.md: not the boxed `kbd`, to keep 28 px).
 * Decorative: the button carries `aria-keyshortcuts` (accessibility.md, "Buttons").
 */
export function ShortcutHint({ shortcut, className }: Props) {
  const { text } = useShortcutHint(shortcut);
  return (
    <span aria-hidden className={cx('max-md:hidden', className)}>
      {text}
    </span>
  );
}
