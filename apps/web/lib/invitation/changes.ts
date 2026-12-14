import { useSyncExternalStore } from 'react';

/**
 * A counter that goes up whenever an invitation was made, resent or revoked in this tab. The Invite dialog lives in
 * the sidebar and the pending list on a page; invitations don't sync (they are plain endpoints), so the list asks the
 * API again when this changes. Plain TypeScript with no React, apart from the hook.
 */
let version = 0;
const listeners = new Set<() => void>();

/** Tells every pending list that the invitations changed. */
export function notifyInvitationsChanged(): void {
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Changes whenever `notifyInvitationsChanged` was called. */
export function useInvitationsVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
}
