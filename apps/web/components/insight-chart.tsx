'use client';

import { IconChartBar, IconChevronRight } from '@tabler/icons-react';
import { useCallback, useState } from 'react';
import { cx } from '../lib/cx';
import { recordsBehind } from '../lib/insights/compute';
import {
  type BarPart,
  type BarsResult,
  type Cell,
  formatValue,
  type InsightResult,
  PLAIN_COLOR,
  partsOf,
  type Series,
  type Unit,
} from '../lib/insights/select';
import { ChartTip, type ChartTipRow } from './chart-tip';
import { CycleChart } from './cycle-chart';
import { EmptyBody } from './empty-state';
import { Icon } from './icon';
import { InsightDonut } from './insight-donut';
import { LazyInsightIssuesDialog, LazyInsightScatter } from './lazy-insight-parts';

/** The part of a chart whose issues are asked for: a bar, one of its segments, or (neither) all of it. */
type Behind = { slice: string | null; segments: readonly string[] | null; heading: string };
type Show = (behind: Behind) => void;

/** A figure or a name that opens the issues behind it. */
const openable = 'cursor-pointer rounded-4 underline-offset-2 hover:underline';

/** At least a sliver for a value above zero, so a small group still shows. */
const share = (value: number, top: number) => (value > 0 ? Math.max(1, (value / top) * 100) : 0);

/** The bars of a chart come in one after another, the last of a long one with the rest. */
const stagger = (at: number) => ({ animationDelay: `${Math.min(at, 12) * 30}ms` });

const UNIT_NAMES: Record<Unit, string> = { issues: 'Issues', points: 'Points', days: 'Median' };

/** What the figures of a tooltip say under it: its share of everything counted, or the issues behind a median. */
function tipNote(unit: Unit, value: number, total: number, issues: number): string {
  if (unit === 'days') return issues === 1 ? '1 issue' : `${issues} issues`;
  return `${Math.round((value / total) * 100)}% of ${total} ${unit}`;
}

function Legend({ series }: { series: readonly Series[] }) {
  if (series.length === 0) return null;
  return (
    <ul
      aria-label="Legend"
      className="m-0 flex list-none flex-wrap gap-x-16 gap-y-4 p-0 text-small text-text-secondary"
    >
      {series.map((each) => (
        <li key={each.key} className="flex items-center gap-6">
          <span aria-hidden className={cx('size-8 shrink-0 rounded-full forced-color-adjust-none', each.color)} />
          {each.name}
        </li>
      ))}
    </ul>
  );
}

type BarProps = {
  name: string;
  parts: readonly BarPart[];
  top: number;
  value: string;
  /** Its place among the bars, for the order they come in. */
  at: number;
  /** What the tooltip of a piece reads. */
  tip: (piece: BarPart) => { rows: ChartTipRow[]; note: string };
  /** Opens the issues of the whole bar, or of one of its pieces. */
  onShow: (piece?: BarPart) => void;
};

function Bar({ name, parts, top, value, at, tip, onShow }: BarProps) {
  const [over, setOver] = useState<string | null>(null);
  let before = 0;
  let label: { piece: BarPart; x: number } | null = null;
  for (const piece of parts) {
    const width = share(piece.size, top);
    if (piece.key === over) label = { piece, x: Math.min(100, before + width / 2) };
    before += width;
  }
  return (
    <>
      {/* 4 px wider than the name on each side, so the button's inset ring clears the letters and isn't cut. */}
      <span className="-mx-4 w-168 shrink-0 truncate px-4 text-text-secondary max-md:w-104" title={name}>
        <button
          type="button"
          aria-label={`Show the issues of ${name}`}
          className={cx(
            openable,
            '-mx-4 max-w-[calc(100%+var(--space-8))] truncate px-4 -outline-offset-2 max-md:min-h-44',
          )}
          onClick={() => onShow()}
        >
          {name}
        </button>
      </span>
      {/* The pointer's way to one piece; the keyboard has the name above and the cells of "Show numbers". */}
      <span aria-hidden className="relative h-16 min-w-0 flex-1 rounded-r-4 bg-surface-chip/60">
        <span className="flex h-full w-full origin-left animate-chart-grow-x gap-2" style={stagger(at)}>
          {parts.map((part) => (
            // biome-ignore lint/a11y/noStaticElementInteractions: hidden from assistive technology, see above
            // biome-ignore lint/a11y/useKeyWithClickEvents: the same
            <span
              key={part.key}
              data-part={part.key}
              className={cx(
                'h-full min-w-0 cursor-pointer forced-color-adjust-none transition-[width,opacity] duration-(--motion-chart-in) ease-(--motion-chart-easing) last:rounded-r-4',
                part.color,
                over !== null && over !== part.key && 'opacity-55',
              )}
              style={{ width: `${share(part.size, top)}%` }}
              onPointerEnter={() => setOver(part.key)}
              onPointerLeave={() => setOver(null)}
              onClick={() => onShow(part)}
            />
          ))}
        </span>
        {label && <ChartTip x={label.x} title={name} {...tip(label.piece)} />}
      </span>
      <span className="w-64 shrink-0 text-right text-text-primary tabular-nums">{value}</span>
    </>
  );
}

/**
 * Horizontal bars, one per slice. Counts and points stack their segments; a median can't be stacked, so for days each
 * segment is a bar of its own under its slice.
 */
function Bars({ result, onShow }: { result: BarsResult; onShow: Show }) {
  const { rows, series, unit } = result;
  const grouped = unit === 'days' && rows.some((row) => row.cells.length > 0);
  const top = Math.max(
    Number.MIN_VALUE,
    ...rows.map((row) => (grouped ? Math.max(row.value, ...row.cells.map((cell) => cell.value)) : row.value)),
  );
  const plain = (key: string, name: string, value: number, color: string = PLAIN_COLOR): BarPart[] => [
    { key, name, color, value, size: value, keys: null },
  ];
  /** The tooltip of a piece of a bar that counts `issues`; a piece of a stacked bar is named. */
  const tip = (issues: number) => (piece: BarPart) => ({
    rows: [
      {
        name: piece.keys ? piece.name : UNIT_NAMES[unit],
        value: formatValue(piece.value, unit),
        color: piece.color,
      },
    ],
    note: tipNote(unit, piece.value, result.total, issues),
  });

  return (
    // Capped: on a wide window a bar of the whole page is a slab, and its figure is far from its name.
    <ul aria-label="Bars" className="m-0 flex w-full min-w-0 max-w-760 list-none flex-col gap-2 p-0 text-small">
      {rows.map((row, at) => (
        <li key={row.key} className="flex flex-col gap-4">
          <div
            className={cx(
              '-mx-8 flex min-h-28 items-center gap-12 rounded-8 px-8 hover:bg-surface-hover',
              grouped && 'mt-4 text-small-medium',
            )}
          >
            <Bar
              at={at}
              tip={tip(row.issues)}
              name={row.name}
              parts={grouped ? plain('all', row.name, row.value, row.color) : partsOf(row, series)}
              top={top}
              value={formatValue(row.value, unit)}
              onShow={(piece) =>
                onShow({
                  slice: row.key,
                  segments: piece?.keys ?? null,
                  heading: piece?.keys ? `${row.name} · ${piece.name}` : row.name,
                })
              }
            />
          </div>
          {grouped && (
            <ul aria-label={row.name} className="m-0 flex list-none flex-col gap-4 p-0 pl-12">
              {row.cells.map((cell: Cell) => (
                <li
                  key={cell.key}
                  className="-mx-8 flex min-h-24 items-center gap-12 rounded-8 px-8 hover:bg-surface-hover"
                >
                  <Bar
                    at={at}
                    tip={tip(cell.issues)}
                    name={cell.name}
                    parts={plain(cell.key, cell.name, cell.value, 'bg-label-purple')}
                    top={top}
                    value={formatValue(cell.value, unit)}
                    onShow={() =>
                      onShow({ slice: row.key, segments: [cell.key], heading: `${row.name} · ${cell.name}` })
                    }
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
function Columns({ result, onShow }: { result: BarsResult; onShow: Show }) {
  const { rows, series, unit } = result;
  const [over, setOver] = useState<string | null>(null);
  // An even top, so the middle gridline has a whole figure.
  const largest = Math.max(1, ...rows.map((row) => row.value));
  const top = largest > 1 ? Math.ceil(largest / 2) * 2 : 1;
  const middle = top > 1 ? top / 2 : 0;
  const ticks = [...new Set([0, Math.floor((rows.length - 1) / 2), rows.length - 1])];
  const overAt = rows.findIndex((row) => row.key === over);
  const read = rows[overAt];
  return (
    <div className="flex max-w-760 gap-8 pt-8">
      <div aria-hidden className="flex h-192 flex-col justify-between text-small text-text-tertiary tabular-nums">
        <span>{top}</span>
        {middle > 0 && <span>{middle}</span>}
        <span>0</span>
      </div>
      <div className="relative flex min-w-0 flex-1 flex-col gap-4">
        {/* Light gridlines at the figures of the axis. */}
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 flex h-192 flex-col justify-between">
          <span className="border-border-default border-t" />
          {middle > 0 && <span className="border-border-default border-t" />}
          <span className="border-border-default border-t" />
        </span>
        <ul
          aria-label="Columns"
          className="relative m-0 flex h-192 list-none items-stretch justify-between gap-2 p-0"
          onPointerLeave={() => setOver(null)}
        >
          {rows.map((row, at) => (
            <li
              key={row.key}
              // A few weeks don't make each column a slab.
              className={cx(
                'relative flex min-w-0 max-w-48 flex-1 flex-col justify-end rounded-t-6',
                over === row.key && 'bg-surface-hover',
              )}
              onPointerEnter={() => setOver(row.key)}
            >
              <span className="sr-only">
                {row.name}: {formatValue(row.value, unit)}
              </span>
              <button
                type="button"
                aria-label={`Show the issues of ${row.name}`}
                className="absolute inset-0 cursor-pointer rounded-4"
                onFocus={() => setOver(row.key)}
                onBlur={() => setOver(null)}
                onClick={() => onShow({ slice: row.key, segments: null, heading: row.name })}
              />
              <span
                className="flex h-full origin-bottom animate-chart-grow-y flex-col-reverse gap-2"
                style={stagger(at)}
              >
                {partsOf(row, series).map((part) => (
                  <span
                    key={part.key}
                    aria-hidden
                    data-part={part.key}
                    className={cx(
                      'relative w-full shrink-0 cursor-pointer forced-color-adjust-none transition-[height] duration-(--motion-chart-in) ease-(--motion-chart-easing) last:rounded-t-4',
                      part.color,
                    )}
                    style={{ height: `${share(part.size, top)}%` }}
                    onClick={() =>
                      onShow({
                        slice: row.key,
                        segments: part.keys,
                        heading: part.keys ? `${row.name} · ${part.name}` : row.name,
                      })
                    }
                  />
                ))}
              </span>
            </li>
          ))}
        </ul>
        {read && (
          <ChartTip
            x={((overAt + 0.5) / rows.length) * 100}
            title={read.name}
            rows={
              series.length > 0
                ? partsOf(read, series).map((part) => ({
                    name: part.name,
                    value: String(part.value),
                    color: part.color,
                  }))
                : [{ name: UNIT_NAMES[unit], value: formatValue(read.value, unit), color: PLAIN_COLOR }]
            }
            note={series.length > 0 ? `${read.issues} ${read.issues === 1 ? 'issue' : 'issues'}` : undefined}
            placement="top"
            className="-mt-8"
          />
        )}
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
type NumbersProps = { result: BarsResult; slice: string; caption: string; onShow: Show };

function Numbers({ result, slice, caption, onShow }: NumbersProps) {
  const { rows, segments, unit } = result;
  const value = unit === 'days' ? 'Median' : unit === 'points' ? 'Points' : null;
  // The table has a cell for every row and segment, so it is only built while it is shown.
  const [open, setOpen] = useState(false);
  return (
    <details className="text-small" onToggle={(event) => setOpen(event.currentTarget.open)}>
      {/* The app's chevron and button look in place of the browser's triangle. */}
      <summary className="-ml-8 inline-flex min-h-button w-fit cursor-pointer select-none list-none items-center gap-6 rounded-8 px-8 text-small-medium text-text-secondary hover:bg-surface-control-hover hover:text-text-primary max-md:min-h-44 [&::-webkit-details-marker]:hidden">
        <Icon as={IconChevronRight} size={12} className={cx('transition-transform', open && 'rotate-90')} />
        Show numbers
      </summary>
      {open && (
        <div className="relative mt-8 max-h-320 overflow-auto">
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
                  {segments.map(({ key, name }) => {
                    const cell = row.cells.find((each) => each.key === key);
                    return (
                      <td key={key} className="py-4 pr-12 tabular-nums">
                        {cell ? (
                          <button
                            type="button"
                            className={openable}
                            onClick={() =>
                              onShow({ slice: row.key, segments: [key], heading: `${row.name} · ${name}` })
                            }
                          >
                            {formatValue(cell.value, unit)}
                          </button>
                        ) : unit === 'days' ? (
                          '–'
                        ) : (
                          0
                        )}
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

function Figures({ result }: { result: Pick<BarsResult, 'stats' | 'unit' | 'issues'> & { total?: number } }) {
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
    // Plain figures side by side: the chart stands in a card of its own, and a tile inside it was a box in a box.
    <dl className="m-0 flex flex-wrap gap-x-32 gap-y-12">
      {figures.map(([label, figure]) => (
        <div key={label} className="flex flex-col">
          <dt className="text-small text-text-tertiary">{label}</dt>
          <dd className="m-0 text-heading-2 text-text-primary tabular-nums">{figure}</dd>
        </div>
      ))}
    </dl>
  );
}

function Notes({ notes }: { notes: readonly string[] }) {
  return notes.map((note) => (
    <p key={note} className="m-0 text-small text-text-tertiary">
      {note}
    </p>
  ));
}

type Props = {
  result: InsightResult;
  workspace: string;
  /** The name of the slice column of the table ("Assignee", "Week"). */
  slice: string;
  /** The chart's heading, the table's caption. */
  title: string;
};

/** One chart and its numbers. Drawn with boxes and SVG: no chart library. */
export function InsightChart({ result, workspace, slice, title }: Props) {
  const [behind, setBehind] = useState<Behind | null>(null);
  const close = useCallback(() => setBehind(null), []);

  if (result.kind === 'loading') {
    return (
      <p role="status" className="m-0 text-small text-text-tertiary">
        Reading the history…
      </p>
    );
  }
  if (result.kind === 'burnup') {
    const first = result.days[0];
    if (result.issues === 0 || !first) {
      return <EmptyBody icon={IconChartBar} sentence="No issues to show." className="py-24" />;
    }
    return (
      <CycleChart days={result.days} startsOn={first.date} endsOn={result.today} today={result.today} pace={false} />
    );
  }
  if (result.issues === 0) {
    return (
      <div className="flex flex-col gap-4">
        <EmptyBody icon={IconChartBar} sentence="No issues to show." className="py-24" />
        <Notes notes={result.notes} />
      </div>
    );
  }
  if (result.kind === 'scatter') {
    return (
      <div className="flex flex-col gap-16">
        <Figures result={result} />
        <Legend series={result.series} />
        <LazyInsightScatter result={result} workspace={workspace} />
        <Notes notes={result.notes} />
      </div>
    );
  }
  // Statuses and priorities are a few parts of one whole, each in its own colour: the only slices a ring can show.
  const donut =
    result.kind === 'bars' &&
    result.unit !== 'days' &&
    result.series.length === 0 &&
    result.rows.length > 1 &&
    result.rows.every((row) => row.color);
  return (
    <div className="flex flex-col gap-16">
      <Figures result={result} />
      <Legend series={result.series} />
      {result.kind === 'columns' ? (
        <Columns result={result} onShow={setBehind} />
      ) : (
        <div className="@container">
          <div className="flex flex-col-reverse gap-16 @2xl:flex-row @2xl:items-center @2xl:gap-48">
            <Bars result={result} onShow={setBehind} />
            {donut && (
              <InsightDonut
                segments={result.rows.map((row) => ({
                  key: row.key,
                  name: row.name,
                  color: row.color as string,
                  value: row.value,
                }))}
                total={result.total}
                unit={result.unit}
                onShow={(segment) => setBehind({ slice: segment.key, segments: null, heading: segment.name })}
              />
            )}
          </div>
        </div>
      )}
      <Notes notes={result.notes} />
      <Numbers result={result} slice={slice} caption={title} onShow={setBehind} />
      {behind && (
        <LazyInsightIssuesDialog
          workspace={workspace}
          heading={behind.heading}
          unit={result.unit}
          // Read from the result on screen, so a change that arrives while it is open shows.
          issues={recordsBehind(result.records, behind.slice, behind.segments)}
          onClose={close}
        />
      )}
    </div>
  );
}
