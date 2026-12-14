'use client';

import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { routes } from '../routes';
import { type NewSavedView, useSavedViewActions } from './use-saved-view-actions';

/**
 * Saves a view and opens it: the end of "Save view" and "Save as new view" (F19). The new view is in the sidebar at
 * once, and its page shows the filters and the layout that were on screen, now as the view's own.
 */
export function useCreateView(workspace: string): (view: NewSavedView) => Promise<boolean> {
  const router = useRouter();
  const { create } = useSavedViewActions();
  return useCallback(
    async (view) => {
      const id = await create(view);
      if (!id) return false;
      router.push(routes.view(workspace, id));
      return true;
    },
    [create, router, workspace],
  );
}
