'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  ariaKeyShortcuts,
  type ShortcutId,
  shortcutDefinition,
  shortcutKeycaps,
  shortcutSpokenText,
  shortcutText,
} from './definitions';
import { isCharacterKey } from './keys';
import { isApplePlatform } from './platform';
import { singleKeyShortcutsEnabled, subscribeToSingleKeyShortcuts } from './preference';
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

/** Whether single-key shortcuts are on. The server can't know, so it renders them on. */
export function useSingleKeyShortcuts() {
  return useSyncExternalStore(subscribeToSingleKeyShortcuts, singleKeyShortcutsEnabled, () => true);
}

/** `aria-keyshortcuts` for a control, without the keys the person turned off. */
export function useAriaKeyShortcuts(id: ShortcutId | undefined) {
  const characterKeys = useSingleKeyShortcuts();
  return id ? ariaKeyShortcuts(id, undefined, characterKeys) : undefined;
}

/**
 * The words of a shortcut hint for this platform; nothing without a shortcut, or when its key is a single character
 * and those are off.
 */
export function useShortcutHint(id: ShortcutId | undefined) {
  const apple = useIsApplePlatform();
  const characterKeys = useSingleKeyShortcuts();
  const none = { text: undefined, spoken: undefined, keycaps: undefined };
  if (!id) return { ...none, aria: undefined };
  const aria = ariaKeyShortcuts(id, apple, characterKeys);
  if (!characterKeys && isCharacterKey(shortcutDefinition(id).keys[0])) return { ...none, aria };
  return {
    text: shortcutText(id, apple),
    spoken: shortcutSpokenText(id, apple),
    keycaps: shortcutKeycaps(id, apple),
    aria,
  };
}
