import { type KeyboardEvent, useCallback, useEffect, useState } from 'react';
import { announce } from '../announce';
import { useSyncEngine, useSyncStatus } from './provider';

export const NOT_READY_TEXT = 'Not ready yet. You can edit in a moment.';
export const NOT_READY_OFFLINE_TEXT = 'Not ready yet. You can edit once you’re back online.';
export const TYPE_AGAIN_TEXT = 'What you typed wasn’t added, the field wasn’t ready. Type it again.';

/** A key that would have changed the text: a character or a deletion, not a shortcut and not a key that moves. */
const changesText = ({ key, ctrlKey, metaKey }: KeyboardEvent) =>
  !ctrlKey && !metaKey && (key.length === 1 || key === 'Backspace' || key === 'Delete');

/**
 * A page shows the copy kept on the device before the session is confirmed, and takes no changes until then
 * (sync-protocol.md, decision 34). A field says so to whoever tries to use it (#659): while they are in it, and, when
 * they typed into it too early, until they type again or leave. `message` is the line to show at the field, or `null`;
 * the rest is what the field tells. An archived project's field is read-only for good, so it is never "not ready".
 */
export function useNotReady(archived = false) {
  const waiting = useSyncEngine() === null && !archived;
  const offline = useSyncStatus().state === 'offline';
  const [inField, setInField] = useState(false);
  const [missed, setMissed] = useState(false);

  let message: string | null = null;
  if (inField && waiting) message = offline ? NOT_READY_OFFLINE_TEXT : NOT_READY_TEXT;
  else if (inField && missed) message = TYPE_AGAIN_TEXT;

  useEffect(() => {
    if (message) announce(message);
  }, [message]);

  const enter = useCallback(() => setInField(true), []);
  const leave = useCallback(() => {
    setInField(false);
    setMissed(false);
  }, []);
  const keyDown = (event: KeyboardEvent) => {
    if (changesText(event)) setMissed(waiting);
  };
  const paste = () => setMissed(waiting);

  return { waiting, message, enter, leave, keyDown, paste };
}
