'use client';

import { useState } from 'react';
import { cx } from '../lib/cx';

/** The stroke of each colour a status or a priority wears (`lib/insights/select.ts`). */
const STROKES: Record<string, string> = {
  'bg-status-backlog': 'stroke-status-backlog',
  'bg-status-todo': 'stroke-status-todo',
  'bg-status-in-progress': 'stroke-status-in-progress',
  'bg-status-in-review': 'stroke-status-in-review',
  'bg-status-done': 'stroke-status-done',
  'bg-status-canceled/45': 'stroke-status-canceled/45',
  'bg-status-canceled/25': 'stroke-status-canceled/25',
  'bg-priority-urgent': 'stroke-priority-urgent',
  'bg-label-orange': 'stroke-label-orange',
  'bg-label-blue': 'stroke-label-blue',
  'bg-label-green': 'stroke-label-green',
  'bg-text-tertiary': 'stroke-text-tertiary',
};

/** The gap between two segments, in hundredths of the ring. */
const GAP = 0.8;

export type DonutSegment = { key: string; name: string; color: string; value: number };

type Props = {
  segments: readonly DonutSegment[];
  total: number;
  /** What the total counts: "issues", "points". */
  unit: string;
  onShow: (segment: DonutSegment) => void;
};

/**
 * The share of each status or priority in the whole, beside its bars. The middle reads the total, or the segment under
 * the pointer. A second drawing of the bars, so it is hidden from a screen reader and the keyboard.
 */
export function InsightDonut({ segments, total, unit, onShow }: Props) {
  const [over, setOver] = useState<string | null>(null);
  const active = segments.find((segment) => segment.key === over);
  let start = 0;
  return (
    <div aria-hidden data-donut className="relative size-176 shrink-0 self-center">
      <svg aria-hidden focusable="false" viewBox="0 0 120 120" className="size-full -rotate-90 overflow-visible">
        {segments.map((segment) => {
          const share = total > 0 ? (segment.value / total) * 100 : 0;
          const at = start;
          start += share;
          const length = segments.length > 1 ? Math.max(0.2, share - GAP) : share;
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: hidden from assistive technology, see above
            <circle
              key={segment.key}
              cx={60}
              cy={60}
              r={50}
              fill="none"
              pathLength={100}
              strokeWidth={over === segment.key ? 18 : 13}
              strokeDashoffset={-at}
              style={{ strokeDasharray: `${length} ${100 - length}` }}
              className={cx(
                'animate-chart-donut cursor-pointer transition-[stroke-width,opacity] duration-(--motion-hover-out)',
                STROKES[segment.color],
                over !== null && over !== segment.key && 'opacity-45',
              )}
              onPointerEnter={() => setOver(segment.key)}
              onPointerLeave={() => setOver(null)}
              onClick={() => onShow(segment)}
            />
          );
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-heading-1 text-text-primary tabular-nums">{active ? active.value : total}</span>
        <span className="max-w-112 truncate text-small text-text-tertiary">
          {active ? `${active.name} · ${Math.round((active.value / total) * 100)}%` : unit}
        </span>
      </div>
    </div>
  );
}
