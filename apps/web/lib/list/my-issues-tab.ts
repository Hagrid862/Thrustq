'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback } from 'react';
import type { PersonTab } from '../store/query';

/** The tabs of My issues (#704), in the order they show. */
export const MY_ISSUES_TABS = [
  { value: 'assigned', label: 'Assigned' },
  { value: 'created', label: 'Created' },
  { value: 'subscribed', label: 'Subscribed' },
  { value: 'activity', label: 'Activity' },
] as const satisfies readonly { value: 'assigned' | PersonTab; label: string }[];

export type MyIssuesTab = (typeof MY_ISSUES_TABS)[number]['value'];

const PARAM = 'tab';

/** The tab named by the address (`?tab=created`), "Assigned" without one, and how to go to another. */
export function useMyIssuesTab(): [MyIssuesTab, (tab: MyIssuesTab) => void] {
  const named = useSearchParams().get(PARAM);
  const tab = MY_ISSUES_TABS.find((entry) => entry.value === named)?.value ?? 'assigned';
  const setTab = useCallback((next: MyIssuesTab) => {
    // The filters and the layout stay: only the tab changes.
    const url = new URL(window.location.href);
    if (next === 'assigned') url.searchParams.delete(PARAM);
    else url.searchParams.set(PARAM, next);
    window.history.replaceState(null, '', url);
  }, []);
  return [tab, setTab];
}
