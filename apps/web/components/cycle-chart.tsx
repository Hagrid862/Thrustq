'use client';

import { daysBetween } from '@thrustq/shared';
import { type KeyboardEvent, type PointerEvent, useState } from 'react';
import { cx } from '../lib/cx';
import { shortDate } from '../lib/cycle/cycles';
import type { CycleDay } from '../lib/cycle/history';

/** The series, drawn and named in this order. Each wears the colour of the status it counts. */
const SERIES = [
  { key: 'scope', label: 'Scope', color: 'text-text-tertiary' },
  { key: 'started', label: 'Started', color: 'text-status-in-progress' },
  { key: 'completed', label: 'Completed', color: 'text-status-done' },
] as const;

const WIDTH = 600;
const HEIGHT = 200;

type Props = {
  /** The days up to today, the first one the cycle's first. */
  days: readonly CycleDay[];
  /** The cycle's first and last day: the chart spans all of it. */
  startsOn: string;
  endsOn: string;
  today: string;
  /** The dashed even pace to the last day. A cycle has one; a period without an end date has none. */
  pace?: boolean;
};

/**
 * A cycle's burn-up chart (#705): scope, started and completed issues at the end of each day, and dashed the even pace
 * that would finish the scope by the last day (not with `pace={false}`, as on Insights). The pointer, or the arrow keys
 * once it has focus, picks a day; the numbers above read that day, else the latest one. A table holds the same numbers
 * for a screen reader.
 */
export function CycleChart({ days, startsOn, endsOn, today, pace = true }: Props) {
  const [picked, setPicked] = useState<number | null>(null);
  const latest = days.length - 1;
  const index = picked === null ? latest : Math.min(picked, latest);
  const day = days[index];
  if (!day) return null;

  const span = daysBetween(startsOn, endsOn);
  // An even top, so the middle gridline has a whole figure.
  const largest = Math.max(1, ...days.map((each) => each.scope));
  const top = largest > 1 ? Math.ceil(largest / 2) * 2 : 1;
  const marks = top > 1 ? [top, top / 2, 0] : [top, 0];
  const x = (at: number) => (span === 0 ? WIDTH / 2 : (at / span) * WIDTH);
  const y = (value: number) => HEIGHT - (value / top) * HEIGHT;
  const scopeNow = days[latest]?.scope ?? 0;

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const at = Math.round(((event.clientX - box.left) / box.width) * span);
    setPicked(Math.max(0, Math.min(latest, at)));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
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

  const read = `${shortDate(day.date, today)}: scope ${day.scope}, started ${day.started}, completed ${day.completed}`;

  return (
    <figure className="m-0 flex flex-col gap-8">
      <figcaption className="flex flex-wrap items-center gap-x-16 gap-y-4 text-small text-text-secondary max-md:grid max-md:grid-cols-2">
        {/* The day the numbers are of comes first, on its own line: a date beside the legend read as one more series. */}
        <span className="col-span-2 basis-full text-text-tertiary tabular-nums">On {shortDate(day.date, today)}</span>
        {SERIES.map((series) => (
          <span key={series.key} className="flex items-center gap-6">
            <span aria-hidden className={cx('h-4 w-12 shrink-0 rounded-full bg-current', series.color)} />
            {series.label}
            <span className="text-text-primary tabular-nums">{day[series.key]}</span>
          </span>
        ))}
        {/* The dashed line has its own mark, drawn as it is. */}
        {pace && span > 0 && (
          <span className="flex items-center gap-6">
            <svg aria-hidden focusable="false" className="h-2 w-16 shrink-0 text-text-tertiary">
              <line x1="0" y1="1" x2="16" y2="1" stroke="currentColor" strokeWidth="2" strokeDasharray="6 4" />
            </svg>
            Even pace
          </span>
        )}
      </figcaption>
      <div className="flex gap-8">
        <div aria-hidden className="-my-8 flex flex-col justify-between text-small text-text-tertiary tabular-nums">
          {marks.map((mark) => (
            <span key={mark}>{mark}</span>
          ))}
        </div>
        {/* A slider over the days: the arrow keys move it, and its value reads the day out. */}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Burn-up chart, day by day"
          aria-valuemin={0}
          aria-valuemax={latest}
          aria-valuenow={index}
          aria-valuetext={read}
          // A finger dragged up or down still scrolls the dialog, and the day it picked stays when it is lifted.
          className="min-w-0 flex-1 touch-pan-y rounded-4 outline-offset-4"
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={(event) => {
            if (event.pointerType !== 'touch') setPicked(null);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setPicked(null)}
        >
          <svg
            aria-hidden
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            preserveAspectRatio="none"
            className="block h-160 w-full overflow-visible"
          >
            {marks.map((mark) => (
              <line
                key={mark}
                x1={0}
                x2={WIDTH}
                y1={y(mark)}
                y2={y(mark)}
                className="text-border-default"
                stroke="currentColor"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {/* A one-day cycle has no pace to draw. */}
            {pace && span > 0 && (
              <line
                x1={0}
                y1={HEIGHT}
                x2={x(span)}
                y2={y(scopeNow)}
                className="text-text-tertiary"
                stroke="currentColor"
                strokeWidth={2}
                strokeDasharray="6 6"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {SERIES.map((series) => (
              <polyline
                key={series.key}
                data-series={series.key}
                // A single day is drawn twice: a line of no length with round caps is a dot, one point is nothing.
                points={(latest === 0 ? [...days, ...days] : days)
                  .map((each, at) => `${x(Math.min(at, latest))},${y(each[series.key])}`)
                  .join(' ')}
                className={series.color}
                fill="none"
                stroke="currentColor"
                strokeWidth={3}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {/*
              The picked day, or the latest: a rule, which also shows a cycle's first day as more than nothing. On the
              last day, unpicked, it would only be a line down the chart's edge.
            */}
            {(picked !== null || latest < span || latest === 0) && (
              <line
                x1={x(index)}
                x2={x(index)}
                y1={0}
                y2={HEIGHT}
                className="text-border-input"
                stroke="currentColor"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
        </div>
      </div>
      <div aria-hidden className="flex gap-8 text-small text-text-tertiary tabular-nums">
        {/* As wide as the y labels, so the first date starts where the plot does. */}
        <span className="invisible h-0">{top}</span>
        <span className="flex min-w-0 flex-1 justify-between">
          <span>{shortDate(startsOn, today)}</span>
          <span>{shortDate(endsOn, today)}</span>
        </span>
      </div>
      {/* A table is not held to the one pixel of `sr-only` itself, so a box around it is. */}
      <div className="sr-only">
        <table>
          <caption>Issues at the end of each day</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              {SERIES.map((series) => (
                <th key={series.key} scope="col">
                  {series.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((each) => (
              <tr key={each.date}>
                <th scope="row">{shortDate(each.date, today)}</th>
                {SERIES.map((series) => (
                  <td key={series.key}>{each[series.key]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
