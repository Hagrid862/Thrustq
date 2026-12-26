'use client';

import { useCallback } from 'react';

/** Under the last whole row: less than the empty top of the next one, so nothing of it shows. */
const BELOW = 4;

/**
 * A list in a box that scrolls ends between two rows, not through one: the box is shortened to the last row that fits
 * whole, again when the rows or the window change. Scrolling stays free. Give the box the returned ref and
 * `position: relative`, so a row's `offsetTop` is measured in it.
 */
export function useWholeRows(rows: string) {
  return useCallback(
    (box: HTMLElement | null) => {
      if (!box || typeof ResizeObserver === 'undefined') return;
      let frame = 0;
      const fit = () => {
        const top = box.scrollTop;
        box.style.maxHeight = '';
        const room = box.clientHeight;
        if (box.scrollHeight <= room) return;
        let end = 0;
        for (const row of box.querySelectorAll<HTMLElement>(rows)) {
          const bottom = row.offsetTop + row.offsetHeight - top + BELOW;
          if (bottom <= room) end = Math.max(end, bottom);
        }
        if (end) box.style.maxHeight = `${end}px`;
        box.scrollTop = top;
      };
      // In the next frame: resizing the box inside the observer's own callback is an error of the loop.
      const schedule = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(fit);
      };
      const size = new ResizeObserver(schedule);
      size.observe(box);
      const content = new MutationObserver(schedule);
      content.observe(box, { childList: true, subtree: true });
      window.addEventListener('resize', schedule);
      return () => {
        cancelAnimationFrame(frame);
        size.disconnect();
        content.disconnect();
        window.removeEventListener('resize', schedule);
      };
    },
    [rows],
  );
}
