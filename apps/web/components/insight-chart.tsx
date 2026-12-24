'use client';

import { useState } from 'react';
import { cx } from '../lib/cx';
import {
  type BarsResult,
  type Cell,
  formatValue,
  type InsightResult,
  type Row,
  type Series,
} from '../lib/insights/select';
import { CycleChart } from './cycle-chart';

/** The one colour of bars without segments. */
const PLAIN = 'bg-label-blue';

/** `value` is what the piece counts, `size` how much of the bar it takes. */
type Part = { key: string; name: string; color: string; value: number; size: number };

/** The coloured pieces of a bar: the legend's series, or the whole value without segments. */
function partsOf(row: Row, series: readonly Series[]): Part[] {
  if (series.length === 0) return [{ key: 'all', name: row.name, color: PLAIN, value: row.value, size: row.value }];
  const parts = series.flatMap(({ key, name, color, keys }) => {
    const value = row.cells.reduce((total, cell) => (keys.includes(cell.key) ? total + cell.value : total), 0);
    return value > 0 ? [{ key, name, color, value }] : [];
  });
  // An issue with two labels is in two pieces but in the row once: the pieces share the row's own length.
  const counted = parts.reduce((total, part) => total + part.value, 0);
  return parts.map((part) => ({ ...part, size: (part.value * row.value) / counted }));
}

/** At least a sliver for a value above zero, so a small group still shows. */
const share = (value: number, top: number) => (value > 0 ? `${Math.max(1, (value / top) * 100)}%` : '0%');

function Legend({ series }: { series: readonly Series[] }) {
  if (series.length === 0) return null;
  return (
    <ul
      aria-label="Legend"
      className="m-0 flex list-none flex-wrap gap-x-16 gap-y-4 p-0 text-small text-text-secondary"
    >
      {series.map((each) => (
        <li key={each.key} className="flex items-center gap-6">
          <span aria-hidden className={cx('size-8 shrink-0 rounded-full', each.color)} />
          {each.name}
        </li>
      ))}
    </ul>
  );
}

function Bar({ name, parts, top, value }: { name: string; parts: readonly Part[]; top: number; value: string }) {
  return (
    <>
      <span className="w-160 shrink-0 truncate text-text-secondary max-md:w-96" title={name}>
        {name}
      </span>
      <span aria-hidden className="flex h-12 min-w-0 flex-1 gap-2">
        {parts.map((part) => (
          <span
            key={part.key}
            data-part={part.key}
            className={cx('h-full min-w-0 last:rounded-r-4', part.color)}
            style={{ width: share(part.size, top) }}
            title={`${name}, ${part.name}: ${part.value}`}
          />
        ))}
      </span>
      <span className="w-64 shrink-0 text-right text-text-primary tabular-nums">{value}</span>
    </>
  );
}

/**
 * Horizontal bars, one per slice. Counts and points stack their segments; a median can't be stacked, so for days each
 * segment is a bar of its own under its slice.
 */
function Bars({ result }: { result: BarsResult }) {
  const { rows, series, unit } = result;
  const grouped = unit === 'days' && rows.some((row) => row.cells.length > 0);
  const top = Math.max(
    Number.MIN_VALUE,
    ...rows.map((row) => (grouped ? Math.max(row.value, ...row.cells.map((cell) => cell.value)) : row.value)),
  );
  const plain = (key: string, name: string, value: number): Part[] => [{ key, name, color: PLAIN, value, size: value }];

  return (
    <ul aria-label="Bars" className="m-0 flex list-none flex-col gap-6 p-0 text-small">
      {rows.map((row) => (
        <li key={row.key} className="flex flex-col gap-4">
          <div className={cx('flex min-h-20 items-center gap-12', grouped && 'pt-8 text-small-medium')}>
            <Bar
              name={row.name}
              parts={grouped ? plain('all', row.name, row.value) : partsOf(row, series)}
              top={top}
              value={formatValue(row.value, unit)}
            />
          </div>
          {grouped && (
            <ul aria-label={row.name} className="m-0 flex list-none flex-col gap-4 p-0 pl-12">
              {row.cells.map((cell: Cell) => (
                <li key={cell.key} className="flex min-h-20 items-center gap-12">
                  <Bar
                    name={cell.name}
                    parts={[
                      { key: cell.key, name: cell.name, color: 'bg-label-purple', value: cell.value, size: cell.value },
                    ]}
                    top={top}
                    value={formatValue(cell.value, unit)}
                  />
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Throughput: one column per week or month, the segments stacked. */
function Columns({ result }: { result: BarsResult }) {
  const { rows, series, unit } = result;
  const top = Math.max(1, ...rows.map((row) => row.value));
  const ticks = [...new Set([0, Math.floor((rows.length - 1) / 2), rows.length - 1])];
  return (
    <div className="flex gap-8">
      <div aria-hidden className="flex h-160 flex-col justify-between text-small text-text-tertiary tabular-nums">
        <span>{top}</span>
        <span>0</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <ul
          aria-label="Columns"
          className="m-0 flex h-160 list-none items-stretch gap-2 border-border-default border-b p-0"
        >
          {rows.map((row) => (
            <li
              key={row.key}
              className="relative flex min-w-0 flex-1 flex-col-reverse gap-2"
              title={`${row.name}: ${formatValue(row.value, unit)}`}
            >
              <span className="sr-only">
                {row.name}: {formatValue(row.value, unit)}
              </span>
              {partsOf(row, series).map((part) => (
                <span
                  key={part.key}
                  aria-hidden
                  data-part={part.key}
                  className={cx('w-full shrink-0 last:rounded-t-4', part.color)}
                  style={{ height: share(part.size, top) }}
                />
              ))}
            </li>
          ))}
        </ul>
        <div aria-hidden className="flex justify-between gap-8 text-small text-text-tertiary">
          {ticks.map((at) => (
            <span key={at}>{rows[at]?.name}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The exact numbers, every segment on its own: what the colours and the folded "Other" don't say. */
function Numbers({ result, slice, caption }: { result: BarsResult; slice: string; caption: string }) {
  const { rows, segments, unit } = result;
  const value = unit === 'days' ? 'Median' : unit === 'points' ? 'Points' : null;
  // The table has a cell for every row and segment, so it is only built while it is shown.
  const [open, setOpen] = useState(false);
  return (
    <details className="text-small" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-24 cursor-pointer rounded-4 text-text-secondary max-md:min-h-44">Show numbers</summary>
      {open && (
        <div className="relative max-h-320 overflow-auto">
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">{caption}</caption>
            <thead>
              <tr className="text-text-tertiary">
                {[slice, 'Issues', ...(value ? [value] : []), ...segments.map((segment) => segment.name)].map(
                  (heading, at) => (
                    // Two people can share a name, so the place is the key.
                    // biome-ignore lint/suspicious/noArrayIndexKey: the columns are built anew each time
                    <th key={at} scope="col" className="py-4 pr-12 font-normal">
                      {heading}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-border-default border-t">
                  <th scope="row" className="py-4 pr-12 font-normal text-text-primary">
                    {row.name}
                  </th>
                  <td className="py-4 pr-12 tabular-nums">{row.issues}</td>
                  {value && <td className="py-4 pr-12 tabular-nums">{formatValue(row.value, unit)}</td>}
                  {segments.map(({ key }) => {
                    const cell = row.cells.find((each) => each.key === key);
                    return (
                      <td key={key} className="py-4 pr-12 tabular-nums">
                        {cell ? formatValue(cell.value, unit) : unit === 'days' ? '–' : 0}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}

function Figures({ result }: { result: BarsResult }) {
  const { stats, unit, total, issues } = result;
  const figures = stats
    ? [
        ['Median', formatValue(stats.median, 'days')],
        ['Average', formatValue(stats.average, 'days')],
        ['75th percentile', formatValue(stats.p75, 'days')],
        ['Issues', String(stats.issues)],
      ]
    : unit === 'points'
      ? [
          ['Points', String(total)],
          ['Issues', String(issues)],
        ]
      : [['Issues', String(issues)]];
  return (
    <dl className="m-0 flex flex-wrap gap-x-32 gap-y-8">
      {figures.map(([label, figure]) => (
        <div key={label} className="flex flex-col">
          <dt className="text-small text-text-tertiary">{label}</dt>
          <dd className="m-0 text-header-title text-text-primary">{figure}</dd>
        </div>
      ))}
    </dl>
  );
}

type Props = {
  result: InsightResult;
  /** The name of the slice column of the table ("Assignee", "Week"). */
  slice: string;
  /** The chart's heading, the table's caption. */
  title: string;
};

/** One chart and its numbers. Drawn with boxes and the burn-up's SVG: no chart library. */
export function InsightChart({ result, slice, title }: Props) {
  if (result.kind === 'loading') {
    return (
      <p role="status" className="m-0 text-small text-text-tertiary">
        Reading the history…
      </p>
    );
  }
  if (result.kind === 'burnup') {
    const first = result.days[0];
    if (result.issues === 0 || !first) return <p className="m-0 text-body text-text-tertiary">No issues to show.</p>;
    return (
      <CycleChart days={result.days} startsOn={first.date} endsOn={result.today} today={result.today} pace={false} />
    );
  }
  if (result.issues === 0) {
    return (
      <div className="flex flex-col gap-4">
        <p className="m-0 text-body text-text-tertiary">No issues to show.</p>
        {result.notes.map((note) => (
          <p key={note} className="m-0 text-small text-text-tertiary">
            {note}
          </p>
        ))}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-16">
      <Figures result={result} />
      <Legend series={result.series} />
      {result.kind === 'columns' ? <Columns result={result} /> : <Bars result={result} />}
      {result.notes.map((note) => (
        <p key={note} className="m-0 text-small text-text-tertiary">
          {note}
        </p>
      ))}
      <Numbers result={result} slice={slice} caption={title} />
    </div>
  );
}
