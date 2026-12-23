/**
 * The sync status the UI reads (#168; glossary, Sync indicator; F17). Framework-free: the engine feeds it what it
 * sees (the connection, failures, a successful pull, the pending count) and the hook `useSyncStatus` reads it.
 *
 * - `offline`: the browser says there is no connection. Changes keep queueing; `pending` counts them.
 * - `error`: online, but the last push or pull failed (the API is down, a 5xx, a bad answer), or sync stopped (a
 *   `401`, removal from the workspace, a client bug). Retried with backoff unless stopped. A pull the API is too busy
 *   for (`503` with `Retry-After`) is not an error: it stays `syncing` while it waits its turn. So is the first time a
 *   new device's first sync is cut off. While a new device is told to wait, `waiting` says so.
 * - `syncing`: online, and changes are waiting to be pushed, or the copy is catching up (the first pull, or the
 *   first after the connection came back).
 * - `idle`: everything is synced. The indicator shows nothing.
 */

import type { RefusedChange } from './refused';

export type SyncStatusState = 'idle' | 'syncing' | 'offline' | 'error';

/** Why sync stopped for good, until the app reloads or the person signs in again. */
export type SyncStopReason =
  | 'unauthorized'
  | 'removed'
  | 'conflict'
  | 'client_error'
  /** The server refuses one queued change (#678): sync goes on once the person discards it. */
  | 'refused'
  | 'upgrade_required'
  | 'closed';

/**
 * Sync stopped and stays stopped on this page, and only a reload can start it again: a client error, or an upgrade that
 * one reload didn't bring. After the other reasons the app takes the person on by itself (sign-in, a removal, a restart)
 * or is on its way out. The queue stays on the device, so nothing is promised about it until then (#671).
 */
export const needsReload = (stopped: SyncStopReason | null) =>
  stopped === 'client_error' || stopped === 'upgrade_required';

export type SyncStatus = {
  state: SyncStatusState;
  /** Queue entries not yet pushed (`pending`), this tab's and other tabs'. */
  pending: number;
  /** Set once sync stopped: nothing is pushed or pulled any more. */
  stopped: SyncStopReason | null;
  /**
   * The local copy holds a pull's answer (it has a cursor): a row missing from it is really missing, not just not
   * downloaded yet. `false` on a new device until the first pull, and after a `reset` until the next one.
   */
  hasCopy: boolean;
  /** Set while the API is too busy to send a new device its first sync: the page says so (#629). */
  waiting?: true;
  /** The queued change the server refuses, with what discarding it takes with it (#678). */
  refused?: RefusedChange;
};

/** What the status is computed from. */
export type SyncStatusInputs = {
  online: boolean;
  pending: number;
  /** The last push or pull failed, and no success came since. */
  failing: boolean;
  /** No pull succeeded yet, or none since the connection came back or a failure. */
  catchingUp: boolean;
  stopped: SyncStopReason | null;
  hasCopy: boolean;
  /** The last pull was told to wait, and no answer has started since. */
  waiting?: boolean;
  refused?: RefusedChange | null;
};

export function computeSyncStatus(inputs: SyncStatusInputs): SyncStatus {
  const { online, pending, failing, catchingUp, stopped, hasCopy, waiting, refused } = inputs;
  let state: SyncStatusState;
  if (!online) state = 'offline';
  else if (stopped !== null || failing) state = 'error';
  else if (pending > 0 || catchingUp) state = 'syncing';
  else state = 'idle';
  const status: SyncStatus = { state, pending, stopped, hasCopy };
  if (waiting && !hasCopy && state === 'syncing') status.waiting = true;
  if (refused) status.refused = refused;
  return status;
}

/** A tiny observable around `computeSyncStatus`: the same object until something the UI reads changes. */
export class SyncStatusTracker {
  private inputs: SyncStatusInputs;
  private current: SyncStatus;
  private readonly listeners = new Set<() => void>();

  constructor(initial: Partial<SyncStatusInputs> = {}) {
    this.inputs = {
      online: true,
      pending: 0,
      failing: false,
      catchingUp: true,
      stopped: null,
      hasCopy: false,
      waiting: false,
      ...initial,
    };
    this.current = computeSyncStatus(this.inputs);
  }

  get(): SyncStatus {
    return this.current;
  }

  get inputsNow(): Readonly<SyncStatusInputs> {
    return this.inputs;
  }

  update(change: Partial<SyncStatusInputs>): void {
    this.inputs = { ...this.inputs, ...change };
    const next = computeSyncStatus(this.inputs);
    const { current } = this;
    const same =
      next.state === current.state &&
      next.pending === current.pending &&
      next.stopped === current.stopped &&
      next.hasCopy === current.hasCopy &&
      next.waiting === current.waiting &&
      next.refused === current.refused;
    if (same) return;
    this.current = next;
    for (const listener of this.listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
