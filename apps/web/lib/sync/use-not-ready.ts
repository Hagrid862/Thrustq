import { type KeyboardEvent, useCallback, useEffect, useState } from 'react';
import { announce } from '../announce';
import { useSyncEngine, useSyncStatus } from './provider';

export const NOT_READY_TEXT = 'Not ready yet. Still checking your session.';
export const NOT_READY_OFFLINE_TEXT = 'Not ready yet. Waiting for the connection.';
export const TYPE_AGAIN_TEXT = 'Your text wasn’t added. Type it again.';

/** What to say, before the session is confirmed, to whoever tries to change something. */
export function useNotReadyText(): string {
  return useSyncStatus().state === 'offline' ? NOT_READY_OFFLINE_TEXT : NOT_READY_TEXT;
}

/**
 * A key that would have changed the text: a character or a deletion, not a shortcut and not a key that moves. `AltGr`
 * types characters, though Windows reports it as `Ctrl`.
 */
const changesText = (event: KeyboardEvent) =>
  (event.getModifierState('AltGraph') || (!event.ctrlKey && !event.metaKey)) &&
  (event.key.length === 1 || event.key === 'Backspace' || event.key === 'Delete');

/**
 * A page shows the copy kept on the device before the session is confirmed, and takes no changes until then
 * (sync-protocol.md, decision 34). A field says so to whoever tries to use it (#659): while they are in it, and, when
 * they typed into it too early, once it is ready, until they type there or leave it. That second line also waits for
 * someone who had already gone on. `message` is the line to show at the field, or `null`; the rest is what the field
 * tells. An archived project's field is read-only for good, so it is never "not ready". `field` names the
 * field to a screen reader where two fields can ask for their text again.
 */
export function useNotReady(archived = false, field?: string) {
  const waiting = useSyncEngine() === null && !archived;
  const notReady = useNotReadyText();
  const [inField, setInField] = useState(false);
  const [missed, setMissed] = useState(false);

  let message: string | null = null;
  if (waiting) {
    if (inField) message = notReady;
  } else if (missed && !archived) message = TYPE_AGAIN_TEXT;

  const spoken = message === TYPE_AGAIN_TEXT && field ? `${field}: ${message}` : message;
  useEffect(() => {
    if (spoken) announce(spoken);
  }, [spoken]);

  const enter = useCallback(() => setInField(true), []);
  const leave = () => {
    setInField(false);
    if (!waiting) setMissed(false);
  };
  const keyDown = (event: KeyboardEvent) => {
    if (changesText(event)) setMissed(waiting);
  };
  const paste = () => setMissed(waiting);
  /** The field's text changed. Not every keyboard says which key it was (an input method, a phone). */
  const typed = () => setMissed(false);

  return { waiting, message, enter, leave, keyDown, paste, typed };
}
