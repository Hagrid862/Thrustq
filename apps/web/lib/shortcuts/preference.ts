/**
 * Whether the single-key shortcuts (`C`, `/`, `J`, `S`, …) work (WCAG 2.1.4, Character Key Shortcuts: a key without a
 * modifier can be pressed by accident, above all with voice control). On unless the person turns them off on the
 * Preferences page or in the shortcut sheet; kept per browser in `localStorage`, like the other things that are about this keyboard and screen.
 */
const KEY = 'thrustq-single-key-shortcuts';

const listeners = new Set<() => void>();

/** The choice while storage refuses writes (a full quota, a locked profile): it then holds as long as the page. */
let unsaved: boolean | null = null;

export function singleKeyShortcutsEnabled(): boolean {
  if (unsaved !== null) return unsaved;
  try {
    return window.localStorage.getItem(KEY) !== 'off';
  } catch {
    // No storage (the server, a browser that blocks it): the default.
    return true;
  }
}

export function setSingleKeyShortcuts(enabled: boolean) {
  try {
    if (enabled) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, 'off');
    unsaved = null;
  } catch {
    unsaved = enabled;
  }
  for (const listener of listeners) listener();
}

/** Calls `listener` when the switch is flipped, in this tab or another. */
export function subscribeToSingleKeyShortcuts(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
