'use client';

import type { NotificationType } from '@thrustq/shared';
import { useCallback, useMemo } from 'react';
import { useIssueMutation } from '../issue/use-issue-mutation';
import { useQuery } from '../store';
import { selectPreferences, type TypePreference } from './preferences';

export type NotificationPreferences = {
  preferences: readonly TypePreference[];
  /** Whether the copy can be changed now. The switches also work offline: the change queues. */
  canEdit: boolean;
  /** Turns one switch of one type, sending only that switch (`notification_preference.set`). */
  set: (type: NotificationType, switchName: 'in_app' | 'email', on: boolean) => void;
};

/** The person's switches in the workspace, and the one mutation that changes them. */
export function useNotificationPreferences(userId: string, workspaceId: string): NotificationPreferences {
  const preferences = useQuery(`preferences:${userId}:${workspaceId}`, (query) =>
    selectPreferences(query, userId, workspaceId),
  );
  const { canEdit, mutate } = useIssueMutation();
  const set = useCallback(
    (type: NotificationType, switchName: 'in_app' | 'email', on: boolean) => {
      if (!canEdit) return;
      void mutate('notification_preference.set', { type, [switchName]: on });
    },
    [canEdit, mutate],
  );
  return useMemo(() => ({ preferences, canEdit, set }), [preferences, canEdit, set]);
}
