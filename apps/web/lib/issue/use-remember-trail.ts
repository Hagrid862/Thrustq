'use client';

import { useEffect } from 'react';
import { useSyncIdentity } from '../sync/provider';
import { rememberTrail } from './trail';

/** Keeps the order of the list or board that calls it, while it shows any issue (`trail.ts`). */
export function useRememberTrail(issueIds: readonly string[]) {
  const identity = useSyncIdentity();
  const workspaceId = identity?.workspaceId;
  const userId = identity?.userId;
  useEffect(() => {
    if (workspaceId && userId && issueIds.length > 0) rememberTrail(workspaceId, userId, issueIds);
  }, [workspaceId, userId, issueIds]);
}
