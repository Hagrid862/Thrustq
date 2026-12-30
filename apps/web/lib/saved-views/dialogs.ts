'use client';

/**
 * Which dialog of a saved view is open (rename, delete, share, save). A small store like the toasts': the sidebar rows,
 * a view's header, the page menus and the command menu ask for one, and `ViewDialogs` in the shell draws it, so a dialog
 * outlives the row or the page it was opened from and closes with its motion.
 */
import type { DisplayOptions, SavedViewLayout, SyncRow } from '@thrustq/shared';
import { useSyncExternalStore } from 'react';
import type { IssueFilters } from '../filters/model';
import type { SavedViewTarget } from './model';

/** What a new view is made from: what is on screen. */
export type ViewSeed = {
  target: SavedViewTarget;
  filters: IssueFilters;
  layout: SavedViewLayout;
  display?: DisplayOptions;
  /** It starts from a saved view ("Save as new view"), which stays as it was. */
  fromView?: boolean;
};

export type ViewDialogRequest =
  /** `view` is the row when the dialog was asked for, so its words stay while it closes after the row is gone. */
  { kind: 'rename' | 'delete' | 'share' | 'unshare'; view: SyncRow<'saved_view'> } | { kind: 'create'; seed: ViewSeed };

export type ViewDialogState = {
  request: ViewDialogRequest;
  open: boolean;
  /** Where focus goes on close, for a dialog opened from a menu. */
  returnFocus: HTMLElement | null;
  /** Another one for every opening, so a form starts empty again. */
  opening: number;
} | null;

let state: ViewDialogState = null;
let openings = 0;
const listeners = new Set<() => void>();

function set(next: ViewDialogState) {
  state = next;
  for (const listener of listeners) listener();
}

export function openViewDialog(request: ViewDialogRequest, returnFocus: HTMLElement | null = null) {
  openings += 1;
  set({ request, open: true, returnFocus, opening: openings });
}

export function closeViewDialog() {
  if (state?.open) set({ ...state, open: false });
}

/** Forgets the dialog altogether: the shell that drew it is gone. */
export function resetViewDialogs() {
  if (state) set(null);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useViewDialog(): ViewDialogState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => null,
  );
}

/**
 * The views being deleted from their own page. The row leaves the local copy before the next page is there, and the
 * page must not say Not found in between.
 */
const leaving = new Set<string>();

export const markLeaving = (viewId: string) => leaving.add(viewId);
export const unmarkLeaving = (viewId: string) => leaving.delete(viewId);
export const isLeaving = (viewId: string) => leaving.has(viewId);
