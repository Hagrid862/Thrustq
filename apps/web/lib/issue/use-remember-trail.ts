'use client';

import { useEffect } from 'react';
import { useSyncIdentity } from '../sync/provider';
import { rememberTrail } from './trail';

/** Keeps the order of the list or board that calls it, while it shows any issue (`trail.ts`). */
export function useRememberTrail(issueIds: readonly string[]) {
  const workspaceId = useSyncIdentity()?.workspaceId;
  useEffect(() => {
    if (workspaceId && issueIds.length > 0) rememberTrail(workspaceId, issueIds);
  }, [workspaceId, issueIds]);
}
