'use client';

import { type FocusEvent, useCallback, useEffect, useRef } from 'react';
import { contentId } from '../components/app-shell';
import { hasMovedAway, restoreLostFocus } from './focus';

/**
 * For a list whose rows can be removed (members, invitations, tokens, webhooks): when the row the person was on goes,
 * focus moves to the next row's first control, or to the list's heading (else the page's content) when there is none.
 *
 * Give each row `data-row={id}`, the list `onFocus` and `onBlur`, and the heading above it `headingRef` with `tabIndex={-1}`.
 * `ids` are the rows in order, `null` while they aren't known.
 */
export function useFocusAfterRemoval<Heading extends HTMLElement = HTMLHeadingElement>(ids: readonly string[] | null) {
  const headingRef = useRef<Heading>(null);
  /** The row that had focus last: the one whose menu or dialog the person used, too. */
  const focused = useRef<string | null>(null);
  const known = useRef<readonly string[]>([]);

  useEffect(() => {
    if (ids === null) return;
    const before = known.current;
    known.current = ids;
    const id = focused.current;
    if (id === null || ids.includes(id) || !before.includes(id)) return;
    focused.current = null;
    const next = before.slice(before.indexOf(id) + 1).find((other) => ids.includes(other));
    restoreLostFocus(() => {
      const row = next === undefined ? null : document.querySelector(`[data-row="${CSS.escape(next)}"]`);
      const target =
        row?.querySelector<HTMLElement>('button, a[href], input') ??
        headingRef.current ??
        document.getElementById(contentId);
      target?.focus();
    });
  });

  const onFocus = useCallback((event: FocusEvent) => {
    // A menu or dialog of a row is a portal: its focus bubbles here but is not inside a row, so the row stays noted.
    const row = event.target.closest('[data-row]');
    if (row) focused.current = row.getAttribute('data-row');
  }, []);

  // Gone elsewhere, blank space too: a removal made later by someone else must not pull the person back.
  const onBlur = useCallback((event: FocusEvent) => {
    if (hasMovedAway(event, event.currentTarget)) focused.current = null;
  }, []);

  return { onFocus, onBlur, headingRef };
}
