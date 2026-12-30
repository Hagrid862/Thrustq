/**
 * The one "needs a connection" guard (ADR 0002, offline table; F17). An action of the table's right-hand column
 * (move an issue, invitations, teams and projects, members and roles, a new label) is an online mutation or a plain
 * online request: it can run only while sync is running and the indicator shows neither the offline line nor an
 * error. Every such action reads `useConnectionGuard()` and nothing else, so they all agree with the indicator,
 * disable the same way (`aria-disabled`, never `disabled`, so the reason stays reachable by keyboard) and say the same
 * words. Framework-free here; the hook is in `provider.tsx`.
 */
import { needsReload, type SyncStatus } from './status';

/** Why an online-only action can't run now: there is no connection, or sync isn't running. */
export const NEEDS_CONNECTION_TEXT = 'Needs a connection';

/** Sync stopped and only a reload starts it again (`needsReload`): the words of the indicator and of what is disabled. */
export const RELOAD_TEXT = 'Sync stopped. Reload the page.';

/** Sync stopped for a change the server refuses (#678): the words of the indicator and of what is disabled. */
export const REFUSED_TEXT = 'Sync stopped. A change couldn’t be sent.';

export type ConnectionGuard = {
  /** Sync is running (the copy is loaded and nothing stopped it): edits can be queued, online or not. */
  canEdit: boolean;
  /** An online-only action can run now. */
  online: boolean;
  /** The reason to show on a disabled online-only action; `undefined` while it can run. */
  unavailable: string | undefined;
};

/**
 * `error` (online, but the server can't be reached) counts as offline, as it does in the indicator: to the person it
 * is the same situation, and an online action would fail the same way.
 */
export function connectionGuard(hasEngine: boolean, status: Pick<SyncStatus, 'state' | 'stopped'>): ConnectionGuard {
  const canEdit = hasEngine && status.stopped === null;
  const online = canEdit && status.state !== 'offline' && status.state !== 'error';
  // Once only a reload, or a discard, starts sync again, a connection would not help (#671, #678).
  const stoppedText = needsReload(status.stopped) ? RELOAD_TEXT : null;
  const reason = status.stopped === 'refused' ? REFUSED_TEXT : (stoppedText ?? NEEDS_CONNECTION_TEXT);
  return { canEdit, online, unavailable: online ? undefined : reason };
}
