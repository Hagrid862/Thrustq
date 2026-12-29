'use client';

import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import {
  SIDEBAR_COMPACT_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_WIDTH_STEP,
  WIDE_QUERY,
} from '../lib/sidebar-state';
import { sidebarPanelId, useSidebar } from './sidebar-provider';

type Props = {
  /** True while dragging, so the dock drops its width transition and follows the pointer. */
  onResizingChange: (resizing: boolean) => void;
};

/**
 * The edge between the docked sidebar and the cards (layout.md: "Drag the edge between 200 and 320 px").
 * An 8 px target centred on the edge that shows a 2 px `border/strong` line on hover and while dragging.
 *
 * A focusable `separator` with its value, so it works without a pointer: `←` / `→` move it 8 px, `Home` and
 * `End` go to 200 and 320, and a double click (or `Enter`) goes back to the default width.
 */
export function SidebarResizeHandle({ onResizingChange }: Props) {
  const sidebar = useSidebar();
  const drag = useRef<{ startX: number; startWidth: number; width: number } | null>(null);
  const [defaultWidth, setDefaultWidth] = useState<number | null>(null);

  // The default width depends on the window (220 below 1280 px), which the server can't know: read after mounting.
  useEffect(() => {
    const query = window.matchMedia(WIDE_QUERY);
    const read = () => setDefaultWidth(query.matches ? SIDEBAR_DEFAULT_WIDTH : SIDEBAR_COMPACT_WIDTH);
    read();
    query.addEventListener('change', read);
    return () => query.removeEventListener('change', read);
  }, []);

  if (!sidebar) return null;
  const { width, setWidth } = sidebar;
  const value = width ?? defaultWidth ?? undefined;
  const currentWidth = () => value ?? SIDEBAR_DEFAULT_WIDTH;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const startWidth = currentWidth();
    drag.current = { startX: event.clientX, startWidth, width: startWidth };
    onResizingChange(true);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current.width = drag.current.startWidth + event.clientX - drag.current.startX;
    setWidth(drag.current.width);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const moved = drag.current.width !== drag.current.startWidth;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (moved) setWidth(drag.current.width, true);
    drag.current = null;
    onResizingChange(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = currentWidth();
    const next = {
      ArrowLeft: current - SIDEBAR_WIDTH_STEP,
      ArrowRight: current + SIDEBAR_WIDTH_STEP,
      Home: SIDEBAR_MIN_WIDTH,
      End: SIDEBAR_MAX_WIDTH,
    }[event.key];
    if (event.key === 'Enter') {
      event.preventDefault();
      setWidth(null, true);
    } else if (next !== undefined) {
      event.preventDefault();
      setWidth(next, true);
    }
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable splitter has no HTML element; `hr` can't take focus or a value.
    <div
      role="separator"
      tabIndex={0}
      aria-label="Resize sidebar"
      aria-orientation="vertical"
      aria-controls={sidebarPanelId}
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      aria-valuenow={value}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onDoubleClick={() => setWidth(null, true)}
      onKeyDown={onKeyDown}
      className="group/handle absolute top-2 -right-1 bottom-2 z-10 flex w-2 cursor-col-resize touch-none justify-center outline-none"
    >
      <span
        aria-hidden
        className="h-full w-0.5 rounded-full transition-colors duration-(--motion-hover-out) group-hover/handle:bg-border-strong group-focus-visible/handle:bg-accent-focus group-active/handle:bg-border-strong"
      />
    </div>
  );
}
