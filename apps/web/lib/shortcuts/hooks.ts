'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { ariaKeyShortcuts, type ShortcutId, shortcutSpokenText, shortcutText } from './definitions';
import { isApplePlatform } from './platform';
import {
  type EscapeOptions,
  registerEscape,
  registerShortcut,
  type ShortcutHandler,
  type ShortcutOptions,
} from './registry';

/** The latest handler without re-registering, which would reorder the `Esc` steps on every render. */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** Binds a shortcut of the table while the component is mounted and `enabled`. */
export function useShortcut(
  id: ShortcutId,
  handler: ShortcutHandler,
  { enabled = true, inOverlay }: ShortcutOptions & { enabled?: boolean } = {},
) {
  const latest = useLatest({ handler, inOverlay });
  useEffect(() => {
    if (!enabled) return;
    return registerShortcut(id, (event) => latest.current.handler(event), {
      inOverlay: (overlay) => latest.current.inOverlay?.(overlay) ?? false,
    });
  }, [id, enabled, latest]);
}

/** Takes part in the `Esc` order while `enabled`: close something (`layer`) or leave the page (`back`). */
export function useEscape(
  handler: ShortcutHandler,
  { enabled = true, level, whileTyping }: EscapeOptions & { enabled?: boolean } = {},
) {
  const latest = useLatest(handler);
  useEffect(() => {
    if (!enabled) return;
    return registerEscape((event) => latest.current(event), { level, whileTyping });
  }, [enabled, level, whileTyping, latest]);
}

const never = () => () => {};

/** `⌘` or `Ctrl`. The server can't know, so it renders `Ctrl` and an Apple browser corrects it on hydration. */
export function useIsApplePlatform() {
  return useSyncExternalStore(never, isApplePlatform, () => false);
}

/** The words of a shortcut hint for this platform; nothing without a shortcut. */
export function useShortcutHint(id: ShortcutId | undefined) {
  const apple = useIsApplePlatform();
  if (!id) return { text: undefined, spoken: undefined, aria: undefined };
  return { text: shortcutText(id, apple), spoken: shortcutSpokenText(id, apple), aria: ariaKeyShortcuts(id, apple) };
}
