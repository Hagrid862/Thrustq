'use client';

import { LineChart, type LineChartSeries } from '@lurtia/lurt';
import { addDays, daysBetween } from '@thrustq/shared';
import { cx } from '../lib/cx';
import { shortDate } from '../lib/cycle/cycles';
import type { CycleDay } from '../lib/cycle/history';

/** The series, drawn and named in this order. Each wears the colour of the status it counts. */
const SERIES: readonly LineChartSeries[] = [
  { key: 'scope', name: 'Scope', color: 'var(--text-tertiary)' },
  { key: 'started', name: 'Started', color: 'var(--status-in-progress)' },
  { key: 'completed', name: 'Completed', color: 'var(--status-done)' },
];
const PACE: LineChartSeries = { key: 'pace', name: 'Even pace', color: 'var(--text-tertiary)', dashed: true };

/** A count; the even pace falls between two. */
const count = (value: number) => String(Math.round(value * 10) / 10);

/** The outermost labels reach past the chart's box, so its focus ring stands further out, where it crosses none. */
const clearRing = cx(
  '[&_[role=slider]:focus-visible]:rounded-md [&_[role=slider]:focus-visible]:shadow-none',
  '[&_[role=slider]:focus-visible]:outline-2 [&_[role=slider]:focus-visible]:outline-offset-6',
  '[&_[role=slider]:focus-visible]:outline-solid [&_[role=slider]:focus-visible]:outline-accent-focus',
);

/**
 * The plot takes the height its tile has over (on a dashboard that is as high as the highest of its row). Lurt gives it
 * a fixed one, which stays the least; a line chart places everything by percentages, so it only stretches.
 */
const fills = cx(
  'grow [&>:has([data-slot=chart-plot])]:grid [&>:has([data-slot=chart-plot])]:grow',
  '[&_:has(>[data-slot=chart-plot])]:h-auto! [&_:has(>[data-slot=chart-plot])]:min-h-50',
);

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
 * that would finish the scope by the last day (not with `pace={false}`, as on Insights). Lurt's `LineChart`: the pointer,
 * or the arrow keys once it has focus, picks a day, and a table holds the same numbers for a screen reader. The line
 * above it says where the latest day stands.
 */
export function CycleChart({ days, startsOn, endsOn, today, pace = true }: Props) {
  const latest = days.at(-1);
  if (!latest) return null;

  const span = daysBetween(startsOn, endsOn);
  // A one-day cycle has no pace to draw.
  const paced = pace && span > 0;
  const byDate = new Map(days.map((day) => [day.date, day]));
  // Every day of the cycle: the lines stop at today and the axis runs on.
  const data = Array.from({ length: span + 1 }, (_, at) => {
    const date = addDays(startsOn, at);
    const day = byDate.get(date);
    return {
      key: date,
      label: shortDate(date, today),
      values: {
        scope: day?.scope,
        started: day?.started,
        completed: day?.completed,
        pace: paced ? (latest.scope * at) / span : undefined,
      },
    };
  });

  return (
    <div className={cx('flex grow flex-col gap-2', clearRing)}>
      <p className="m-0 text-small text-text-secondary">
        {shortDate(latest.date, today)}: {latest.scope} in scope, {latest.started} started, {latest.completed} completed
      </p>
      <LineChart
        aria-label="Burn-up chart, day by day"
        categoryLabel="Day"
        data={data}
        series={paced ? [...SERIES, PACE] : SERIES}
        height={200}
        className={fills}
        formatValue={count}
        // Nobody counts one and a half issues: the axis marks whole numbers only.
        formatTick={(value) => (Number.isInteger(value) ? String(value) : '')}
      />
    </div>
  );
}
