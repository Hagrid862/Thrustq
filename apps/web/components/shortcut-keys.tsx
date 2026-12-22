'use client';

import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useShortcutHint } from '../lib/shortcuts/hooks';
import { Kbd } from './kbd';

type Props = Omit<Parameters<typeof Kbd>[0], 'children' | 'id'> & { shortcut: ShortcutId };

/**
 * The keycap of a shortcut, from the registry: `⌘\` on Apple platforms, `Ctrl \` elsewhere. A screen
 * reader hears the key's name. Pass `aria-hidden` where the control already has `aria-keyshortcuts`.
 */
export function ShortcutKeys({ shortcut, ...rest }: Props) {
  const { text, spoken } = useShortcutHint(shortcut);
  if (!text) return null;
  return (
    <Kbd {...rest} className={cx('max-md:hidden', rest.className)}>
      {rest['aria-hidden'] || text === spoken ? (
        text
      ) : (
        <>
          <span aria-hidden>{text}</span>
          <span className="sr-only">{spoken}</span>
        </>
      )}
    </Kbd>
  );
}
