'use client';

import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useShortcutHint } from '../lib/shortcuts/hooks';
import { Kbd } from './kbd';

type Props = Omit<Parameters<typeof Kbd>[0], 'children' | 'id'> & { shortcut: ShortcutId };

/**
 * The keycap of a shortcut, from the registry: `⌘\` on Apple platforms, `Ctrl \` elsewhere; a sequence (`G` then `I`)
 * has a keycap per key. A screen reader hears the key's name. Pass `aria-hidden` where the control already has
 * `aria-keyshortcuts`.
 */
export function ShortcutKeys({ shortcut, ...rest }: Props) {
  const { text, spoken, keycaps } = useShortcutHint(shortcut);
  if (!text || !keycaps) return null;
  const hidden = Boolean(rest['aria-hidden']);
  const className = cx('max-md:hidden', rest.className);
  if (keycaps.length > 1) {
    return (
      <span aria-hidden={rest['aria-hidden']} className={cx('inline-flex shrink-0 gap-0.5', className)}>
        {keycaps.map((key, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the keys of one sequence, which never reorder.
          <Kbd key={index} aria-hidden={!hidden || undefined}>
            {key}
          </Kbd>
        ))}
        {!hidden && <span className="sr-only">{spoken}</span>}
      </span>
    );
  }
  return (
    <Kbd {...rest} className={className}>
      {hidden || text === spoken ? (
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
