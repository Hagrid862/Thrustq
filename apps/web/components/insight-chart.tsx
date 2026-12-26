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
} from '../lib/insights/select';
import { CycleChart } from './cycle-chart';
import { EmptyBody } from './empty-state';
import { Icon } from './icon';
import { LazyInsightIssuesDialog, LazyInsightScatter } from './lazy-insight-parts';

/** The part of a chart whose issues are asked for: a bar, one of its segments, or (neither) all of it. */
type Behind = { slice: string | null; segments: readonly string[] | null; heading: string };
type Show = (behind: Behind) => void;

/** A figure or a name that opens the issues behind it. */
const openable = 'cursor-pointer rounded-4 underline-offset-2 hover:underline';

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
  /** Opens the issues of the whole bar, or of one of its pieces. */
  onShow: (piece?: BarPart) => void;
};

function Bar({ name, parts, top, value, onShow }: BarProps) {
  return (
    <>
      {/*
        4 px wider than the name on each side, so the button's inset ring clears the letters. The button cuts a long
        name itself: a box that clipped it would cut the ring of the 44 px target, which reaches past a phone's row.
      */}
      <span className="-mx-4 flex w-168 shrink-0 px-4 text-text-secondary max-md:w-104" title={name}>
        <button
          type="button"
          aria-label={`Show the issues of ${name}`}
          className={cx(openable, '-mx-4 min-w-0 truncate px-4 -outline-offset-2 max-md:-my-2 max-md:min-h-44')}
          onClick={() => onShow()}
        >
          {name}
        </button>
      </span>
      {/* The pointer's way to one piece; the keyboard has the name above and the cells of "Show numbers". */}
      <span aria-hidden className="flex h-12 min-w-0 flex-1 gap-2 rounded-r-4 bg-surface-chip/60">
        {parts.map((part) => (
          // biome-ignore lint/a11y/noStaticElementInteractions: hidden from assistive technology, see above
          // biome-ignore lint/a11y/useKeyWithClickEvents: the same
          <span
            key={part.key}
            data-part={part.key}
            className={cx('h-full min-w-0 cursor-pointer forced-color-adjust-none last:rounded-r-4', part.color)}
            style={{ width: share(part.size, top) }}
            title={`${name}, ${part.name}: ${part.value}`}
            onClick={() => onShow(part)}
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

  return (
    // A phone's names are 44 px targets, which would set the bars far apart: they reach into the rows' own gaps.
    <ul aria-label="Bars" className="m-0 flex list-none flex-col gap-6 p-0 text-small max-md:gap-0">
      {rows.map((row) => (
        <li key={row.key} className="flex flex-col gap-4">
          <div className={cx('flex min-h-20 items-center gap-12', grouped && 'pt-8 text-small-medium')}>
            <Bar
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
                <li key={cell.key} className="flex min-h-20 items-center gap-12">
                  <Bar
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
  // An even top, so the middle gridline has a whole figure.
  const largest = Math.max(1, ...rows.map((row) => row.value));
  const top = largest > 1 ? Math.ceil(largest / 2) * 2 : 1;
  const middle = top > 1 ? top / 2 : 0;
  const ticks = [...new Set([0, Math.floor((rows.length - 1) / 2), rows.length - 1])];
  return (
    <div className="flex gap-8">
      <div aria-hidden className="flex h-160 flex-col justify-between text-small text-text-tertiary tabular-nums">
        <span>{top}</span>
        {middle > 0 && <span>{middle}</span>}
        <span>0</span>
      </div>
      <div className="relative flex min-w-0 flex-1 flex-col gap-4">
        {/* Light gridlines at the figures of the axis. */}
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 flex h-160 flex-col justify-between">
          <span className="border-border-default border-t" />
          {middle > 0 && <span className="border-border-default border-t" />}
          <span className="border-border-default border-t" />
        </span>
        <ul aria-label="Columns" className="relative m-0 flex h-160 list-none items-stretch justify-between gap-2 p-0">
          {rows.map((row) => (
            <li
              key={row.key}
              // A few weeks don't make each column a slab.
              className="relative flex min-w-0 max-w-48 flex-1 flex-col-reverse gap-2"
              title={`${row.name}: ${formatValue(row.value, unit)}`}
            >
              <span className="sr-only">
                {row.name}: {formatValue(row.value, unit)}
              </span>
              <button
                type="button"
                aria-label={`Show the issues of ${row.name}`}
                className="absolute inset-0 cursor-pointer rounded-4"
                onClick={() => onShow({ slice: row.key, segments: null, heading: row.name })}
              />
              {partsOf(row, series).map((part) => (
                <span
                  key={part.key}
                  aria-hidden
                  data-part={part.key}
                  className={cx(
                    'relative w-full shrink-0 cursor-pointer forced-color-adjust-none last:rounded-t-4',
                    part.color,
                  )}
                  style={{ height: share(part.size, top) }}
                  onClick={() =>
                    onShow({
                      slice: row.key,
                      segments: part.keys,
                      heading: part.keys ? `${row.name} · ${part.name}` : row.name,
                    })
                  }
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
  // Plain figures over the chart, no tiles: a box round one number was a card with nothing beside it.
  return (
    // Closer on a phone, where four figures of days then keep to one line.
    <dl className="m-0 flex flex-wrap gap-x-32 gap-y-8 max-md:gap-x-20">
      {figures.map(([label, figure]) => (
        <div key={label} className={figures.length > 1 ? 'flex flex-col gap-2' : 'flex items-baseline gap-6'}>
          <dt className="text-small text-text-tertiary">{label}</dt>
          <dd
            className={cx(
              'm-0 text-text-primary tabular-nums',
              figures.length > 1 ? 'text-section' : 'text-small-medium',
            )}
          >
            {figure}
          </dd>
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

/** A chart that counts nothing: in the middle of the room it has. */
function NoIssues({ className = 'flex-1' }: { className?: string }) {
  return (
    <EmptyBody
      icon={IconChartBar}
      sentence="No issues to show"
      hint="Change what the chart counts, or create an issue."
      className={cx('py-24', className)}
    />
  );
}

type Props = {
  result: InsightResult;
  workspace: string;
  /** The name of the slice column of the table ("Assignee", "Week"). */
  slice: string;
  /** The chart's heading, the table's caption. */
  title: string;
};

/** One chart and its numbers. Drawn with boxes and the burn-up's SVG: no chart library. */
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
      return <NoIssues />;
    }
    return (
      <CycleChart days={result.days} startsOn={first.date} endsOn={result.today} today={result.today} pace={false} />
    );
  }
  if (result.issues === 0) {
    return (
      // What was left out is said right under the empty state, on its centre line, not at the foot of the page.
      <div className="flex flex-1 flex-col justify-center gap-4 text-center">
        <NoIssues className="" />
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
  return (
    <div className="flex flex-col gap-16">
      <Figures result={result} />
      <Legend series={result.series} />
      {result.kind === 'columns' ? (
        <Columns result={result} onShow={setBehind} />
      ) : (
        <Bars result={result} onShow={setBehind} />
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
