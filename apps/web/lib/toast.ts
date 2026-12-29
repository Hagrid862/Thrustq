/**
 * The toast store (components.md, #36). Plain TypeScript with no React, so anything in the browser can
 * raise a toast with `toast()`, the sync engine included. `ToastViewport` draws what is in here.
 */
import tokens from '../tokens/motion.json' with { type: 'json' };

/** `rollback` is an optimistic change that was refused. Name the issue and the reason in the text. */
export type ToastKind = 'message' | 'rollback';

/** The one button a toast may carry ("Open"). Running it also dismisses the toast. */
export type ToastAction = { label: string; onClick: () => void };

export type ToastOptions = { kind?: ToastKind; action?: ToastAction };

export type ToastEntry = {
  id: string;
  text: string;
  kind: ToastKind;
  action?: ToastAction;
  /** Dismissed and fading out. */
  leaving: boolean;
};

const milliseconds = (token: { $value: string }) => Number.parseInt(token.$value, 10);

export const TOAST_LIMIT = 3;
export const TOAST_SHOWN_MS = milliseconds(tokens.motion['toast-shown']);
export const TOAST_SHOWN_ACTION_MS = milliseconds(tokens.motion['toast-shown-action']);
export const TOAST_OUT_MS = milliseconds(tokens.motion['toast-out']);

const empty: readonly ToastEntry[] = [];
const listeners = new Set<() => void>();
let entries = empty;
let count = 0;

function update(next: readonly ToastEntry[]) {
  entries = next;
  for (const listener of listeners) listener();
}

/**
 * Raises a toast and returns its id. The newest is on top; a fourth sends the oldest away.
 * The time it stays (4 s, 6 s with an action) runs only while the viewport shows it.
 *
 * ```ts
 * toast('Link copied');
 * toast('WEB-43 created', { action: { label: 'Open', onClick: openIssue } });
 * toast('Couldn’t save WEB-42: you no longer have access.', { kind: 'rollback' });
 * ```
 */
export function toast(text: string, { kind = 'message', action }: ToastOptions = {}): string {
  count += 1;
  const id = `toast-${count}`;
  const staying = entries.filter((entry) => !entry.leaving);
  update([{ id, text, kind, action, leaving: false }, ...entries]);
  for (const oldest of staying.slice(TOAST_LIMIT - 1)) dismissToast(oldest.id);
  return id;
}

/** Fades a toast out and removes it. Does nothing if it is already gone. */
export function dismissToast(id: string) {
  if (!entries.some((entry) => entry.id === id && !entry.leaving)) return;
  update(entries.map((entry) => (entry.id === id ? { ...entry, leaving: true } : entry)));
  setTimeout(() => update(entries.filter((entry) => entry.id !== id)), TOAST_OUT_MS);
}

/** Removes every toast at once, e.g. on sign-out. */
export function clearToasts() {
  update(empty);
}

export function subscribeToToasts(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Newest first. The same array until something changes. */
export function getToasts() {
  return entries;
}

/** Nothing raises toasts on the server. */
export function getServerToasts() {
  return empty;
}
