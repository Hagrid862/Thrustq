'use client';

import { useWorkspaceRole } from '../store/hooks';
import { useSyncIdentity } from '../sync/provider';

/**
 * The person's id when they are an admin, else `null`. An admin sees a private project only as its member, so the server
 * keeps them on the list of one they create or make private (#715): the dialogs tick them and say so.
 */
export function useSelfOnList(): string | null {
  const userId = useSyncIdentity()?.userId;
  return useWorkspaceRole(userId) === 'admin' ? (userId ?? null) : null;
}
