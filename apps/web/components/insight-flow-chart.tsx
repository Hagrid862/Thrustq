'use client';

import { type KeyboardEvent, type PointerEvent, useId, useState } from 'react';
import { cx } from '../lib/cx';
import { shortDate } from '../lib/cycle/cycles';
import type { OverviewWeek } from '../lib/insights/overview-figures';
import { formatDays } from '../lib/insights/select';
import { ChartTip } from './chart-tip';

/** The series, drawn and named in this order: the colours the tiles of the same figures wear. */
const SERIES = [
  { key: 'created', label: 'Created', color: 'text-label-blue', dot: 'bg-label-blue' },
  { key: 'completed', label: 'Completed', color: 'text-accent-600', dot: 'bg-accent-600' },
] as const;

const WIDTH = 600;
const HEIGHT = 200;

/** An even number at or above `value`, so the middle gridline has a whole figure. */
function niceTop(value: number): number {
  if (value <= 4) return 4;
  const unit = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 4, 6, 8, 10].find((each) => each * unit >= value) ?? 10;
  return step * unit;
}

type Props = { weeks: readonly OverviewWeek[]; today: string };

/**
 * Issues created and completed week by week, two lines over their washes. The pointer, or the arrow keys once it has
 * focus, picks a week and its figures stand over it; the same weeks are a list for a screen reader.
 */
export function InsightFlowChart({ weeks, today }: Props) {
  const [picked, setPicked] = useState<number | null>(null);
  const gradient = useId();
  const latest = weeks.length - 1;
  const index = picked === null ? latest : Math.min(picked, latest);
  const week = weeks[index];
  if (!week) return null;

  const top = niceTop(Math.max(...weeks.map((each) => Math.max(each.created, each.completed))));
  const step = WIDTH / Math.max(1, latest);
  const y = (value: number) => HEIGHT - (value / top) * HEIGHT;
  const range = (each: OverviewWeek) => `${shortDate(each.from, today)} – ${shortDate(each.to, today)}`;
  const figures = (each: OverviewWeek) =>
    `${each.created} created, ${each.completed} completed${
      each.cycle === null ? '' : `, median cycle time ${formatDays(each.cycle)}`
    }`;

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const at = Math.round(((event.clientX - box.left) / box.width) * latest);
    setPicked(Math.max(0, Math.min(latest, at)));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const next = {
      ArrowLeft: index - 1,
      ArrowDown: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index + 1,
      Home: 0,
      End: latest,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setPicked(Math.max(0, Math.min(latest, next)));
  };

  const at = (value: number) => `${(value / Math.max(1, latest)) * 100}%`;

  return (
    <div className="flex flex-1 flex-col gap-8">
      <div aria-hidden className="flex gap-16 text-small text-text-secondary">
        {SERIES.map((series) => (
          <span key={series.key} className="flex items-center gap-6">
            <span className={cx('size-8 shrink-0 rounded-full forced-color-adjust-none', series.dot)} />
            {series.label}
          </span>
        ))}
      </div>
      <div className="flex min-h-192 flex-1 gap-8 pt-8">
        <div aria-hidden className="-my-8 flex flex-col justify-between text-small text-text-tertiary tabular-nums">
          <span>{top}</span>
          <span>{top / 2}</span>
          <span>0</span>
        </div>
        <div
          role="slider"
          tabIndex={0}
          aria-label="Created and completed, week by week"
          aria-valuemin={0}
          aria-valuemax={latest}
          aria-valuenow={index}
          aria-valuetext={`${range(week)}: ${figures(week)}`}
          className="relative min-w-0 flex-1 touch-pan-y rounded-4 outline-offset-4"
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={(event) => {
            if (event.pointerType !== 'touch') setPicked(null);
          }}
          onFocus={() => setPicked(index)}
          onBlur={() => setPicked(null)}
          onKeyDown={onKeyDown}
        >
          <svg
            aria-hidden
            focusable="false"
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible"
          >
            {[0, 0.5, 1].map((share) => (
              <line
                key={share}
                x1={0}
                x2={WIDTH}
                y1={HEIGHT * share}
                y2={HEIGHT * share}
                className="text-border-default"
                stroke="currentColor"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <g className="animate-chart-reveal">
              {SERIES.map((series) => {
                const line = weeks.map((each, i) => `${i * step},${y(each[series.key])}`).join(' L');
                return (
                  <g key={series.key} data-series={series.key} className={series.color}>
                    <linearGradient id={`${gradient}-${series.key}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor="currentColor" stopOpacity={0.28} />
                      <stop offset="1" stopColor="currentColor" stopOpacity={0} />
                    </linearGradient>
                    <path d={`M0,${HEIGHT} L${line} L${WIDTH},${HEIGHT} Z`} fill={`url(#${gradient}-${series.key})`} />
                    <path
                      d={`M${line}`}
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
            </g>
          </svg>
          {picked !== null && (
            <>
              <span
                aria-hidden
                className="pointer-events-none absolute inset-y-0 border-border-input border-l"
                style={{ left: at(index) }}
              />
              {SERIES.map((series) => (
                <span
                  key={series.key}
                  aria-hidden
                  className={cx(
                    'pointer-events-none absolute size-8 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface-raised',
                    series.dot,
                  )}
                  style={{ left: at(index), top: `${(y(week[series.key]) / HEIGHT) * 100}%` }}
                />
              ))}
              <ChartTip
                x={(index / Math.max(1, latest)) * 100}
                title={range(week)}
                rows={SERIES.map((series) => ({
                  name: series.label,
                  value: String(week[series.key]),
                  color: series.dot,
                }))}
                placement="top"
                className="-mt-8"
              />
            </>
          )}
        </div>
      </div>
      <div aria-hidden className="flex gap-8 text-small text-text-tertiary tabular-nums">
        {/* As wide as the y labels, so the first date starts where the plot does. */}
        <span className="invisible h-0">{top}</span>
        <span className="flex min-w-0 flex-1 justify-between">
          {[0, Math.floor(latest / 2), latest].map((i) => (
            <span key={i}>{shortDate(weeks[i]?.from ?? today, today)}</span>
          ))}
        </span>
      </div>
      <ul aria-label="Week by week" className="sr-only">
        {weeks.map((each) => (
          <li key={each.from}>
            {range(each)}: {figures(each)}
          </li>
        ))}
      </ul>
    </div>
  );
}
