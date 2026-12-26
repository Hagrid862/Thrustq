'use client';

import { type PointerEvent, useState } from 'react';
import { cx } from '../lib/cx';
import { ChartTip } from './chart-tip';

const HEIGHT = 32;

type Props = {
  /** One per week, oldest first; `null` for a week without a figure. */
  values: readonly (number | null)[];
  /** The tooltip of a week. */
  read: (at: number) => { title: string; value: string };
  /** Its colour, as a text class: the line and the wash under it take it. */
  color: string;
};

/**
 * The twelve weeks behind a tile: a line over a soft wash, no axes. A week without a figure breaks the line. Hidden
 * from a screen reader, which reads the same weeks in the list of the trend chart.
 */
export function InsightSpark({ values, read, color }: Props) {
  const [over, setOver] = useState<number | null>(null);
  const top = Math.max(Number.MIN_VALUE, ...values.map((value) => value ?? 0));
  const step = 100 / Math.max(1, values.length - 1);
  // Two units off each edge, so the line and its dot are never cut.
  const y = (value: number) => HEIGHT - 3 - (value / top) * (HEIGHT - 6);

  /** The unbroken stretches of the line. */
  const runs: { at: number; value: number }[][] = [];
  let run: { at: number; value: number }[] = [];
  for (const [at, value] of values.entries()) {
    if (value === null) {
      if (run.length > 0) runs.push(run);
      run = [];
    } else run.push({ at, value });
  }
  if (run.length > 0) runs.push(run);

  const latest = runs.at(-1)?.at(-1);
  const hovered = over === null ? null : values[over];
  const dot = over !== null && hovered != null ? { at: over, value: hovered } : latest;
  const tip = over === null ? null : read(over);

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const at = Math.round(((event.clientX - box.left) / box.width) * (values.length - 1));
    setOver(Math.max(0, Math.min(values.length - 1, at)));
  };

  return (
    <div
      aria-hidden
      className={cx('relative mt-auto h-32 touch-pan-y', color)}
      onPointerMove={pick}
      onPointerDown={pick}
      onPointerLeave={() => setOver(null)}
    >
      <svg
        aria-hidden
        focusable="false"
        viewBox={`0 0 100 ${HEIGHT}`}
        preserveAspectRatio="none"
        className="block size-full animate-chart-reveal overflow-visible"
      >
        {runs.map((points) => {
          const line = points.map((point) => `${point.at * step},${y(point.value)}`).join(' L');
          const first = points[0];
          const last = points.at(-1);
          if (!first || !last) return null;
          return (
            <g key={first.at}>
              <path
                d={`M${first.at * step},${HEIGHT} L${line} L${last.at * step},${HEIGHT} Z`}
                fill="currentColor"
                className="opacity-12"
              />
              {/* A stretch of one week is a dot: a line of no length with round caps. */}
              <path
                d={points.length === 1 ? `M${line} l0,0` : `M${line}`}
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
      </svg>
      {dot && (
        <span
          className="pointer-events-none absolute size-8 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current ring-2 ring-surface-raised"
          style={{ left: `${dot.at * step}%`, top: `${(y(dot.value) / HEIGHT) * 100}%` }}
        />
      )}
      {tip && over !== null && <ChartTip x={over * step} title={tip.title} note={tip.value} />}
    </div>
  );
}
