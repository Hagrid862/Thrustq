'use client';

import { useCallback } from 'react';
import { useIssueMutate } from '../issue/use-issue-mutation';
import { uuid7 } from '../local-db/uuid7';
import { type DocumentPlace, UNTITLED } from './documents';

/** Makes an untitled document and gives its ID, or `null` when nothing was queued. Works offline. */
export function useCreateDocument(): (place: DocumentPlace, parentId?: string) => Promise<string | null> {
  const mutate = useIssueMutate();
  return useCallback(
    async (place, parentId) => {
      const id = uuid7();
      const handle = await mutate('document.create', {
        id,
        title: UNTITLED,
        team_id: place.teamId,
        project_id: place.projectId,
        parent_id: parentId ?? null,
      });
      return handle ? id : null;
    },
    [mutate],
  );
}
