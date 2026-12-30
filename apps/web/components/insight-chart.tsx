'use client';

import {
  BarChart,
  type BarChartProps,
  type ChartDatum,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  NativeTable,
  NativeTableBody,
  NativeTableHead,
  Presence,
} from '@lurtia/lurt';
import { useCallback, useId, useMemo, useState } from 'react';
import { cx } from '../lib/cx';
import { recordsBehind } from '../lib/insights/compute';
import {
  type BarsResult,
  cssColor,
  formatValue,
  type InsightResult,
  partsOf,
  type Series,
  type Unit,
} from '../lib/insights/select';
import { useEverPresent } from '../lib/use-ever-present';
import { useKeptDialog } from '../lib/use-kept-dialog';
import { usePhone } from '../lib/use-phone';
import { Appear } from './appear';
import { CycleChart } from './cycle-chart';
import { ChartPlaceholder, insightPanel } from './insight-tile';
import { LazyInsightIssuesDialog, LazyInsightScatter } from './lazy-insight-parts';
import { stateArrival } from './list-heading';

/** The part of a chart whose issues are asked for: a bar, one of its segments, or (neither) all of it. */
type Behind = { slice: string | null; segments: readonly string[] | null; heading: string };
type Show = (behind: Behind) => void;

/** A figure that opens the issues behind it. */
const openable = 'touch-target cursor-pointer rounded-xs underline-offset-2 motion-state hover:underline';

/**
 * Lurt writes a value from the number that sets its length. A bar segmented by label shares its length among more pieces
 * than it has issues, so each length is kept apart from the others (by a hair) and written as what it counts.
 */
function lengths() {
  const written = new Map<number, string>();
  return {
    of(size: number, text: string): number {
      let length = size;
      while (written.has(length) && written.get(length) !== text) length *= 1 + Number.EPSILON;
      written.set(length, text);
      return length;
    },
    write: (length: number): string => written.get(length) ?? String(length),
  };
}

/** A segment's key among a chart's series and data: none of them is empty, as "No label" would be. */
const seriesKey = (key: string) => `s:${key}`;

/** What a bar opens, and what it comes to. */
type Opens = { whole: Behind; parts: ReadonlyMap<string, Behind>; value: string };

/**
 * The bars of a result as Lurt draws them, and what each opens. Counts and points stack their segments; a median can't
 * be stacked, so for days each segment is a bar of its own under its slice.
 */
export function barsOf(result: BarsResult) {
  const { rows, series, unit } = result;
  const grouped = unit === 'days' && rows.some((row) => row.cells.length > 0);
  const stacked = series.length > 0;
  const written = lengths();
  const opens = new Map<string, Opens>();
  const data: ChartDatum[] = [];
  const add = (
    datum: ChartDatum & { key: string },
    value: number,
    whole: Behind,
    parts: Opens['parts'] = new Map(),
  ) => {
    data.push(datum);
    opens.set(datum.key, { whole, parts, value: formatValue(value, unit) });
  };

  for (const row of rows) {
    const key = `r:${row.key}`;
    const whole: Behind = { slice: row.key, segments: null, heading: row.name };
    if (stacked) {
      const pieces = partsOf(row, series);
      add(
        {
          key,
          label: row.name,
          values: Object.fromEntries(
            pieces.map((piece) => [seriesKey(piece.key), written.of(piece.size, formatValue(piece.value, unit))]),
          ),
        },
        row.value,
        whole,
        new Map(
          pieces.map((piece) => [
            seriesKey(piece.key),
            { slice: row.key, segments: piece.keys, heading: `${row.name} · ${piece.name}` },
          ]),
        ),
      );
      continue;
    }
    add({ key, label: row.name, values: { value: row.value } }, row.value, whole);
    if (!grouped) continue;
    for (const cell of row.cells) {
      const heading = `${row.name} · ${cell.name}`;
      add(
        // The arrow sets a segment in under its slice; only the eye reads the axis. `c:` colours its bar.
        { key: `c:${row.key}/${cell.key}`, label: `↳ ${cell.name}`, title: heading, values: { value: cell.value } },
        cell.value,
        { slice: row.key, segments: [cell.key], heading },
      );
    }
  }

  return {
    data,
    opens,
    stacked,
    series: stacked
      ? series.map((each: Series) => ({ key: seriesKey(each.key), name: each.name, color: cssColor(each.color) }))
      : [{ key: 'value', name: unit === 'days' ? 'Median' : unit === 'points' ? 'Points' : 'Issues' }],
    formatValue: stacked ? written.write : (value: number) => formatValue(value, unit),
  };
}

/** The values along an axis, short enough to stand side by side. */
const tick = (unit: Unit) => (value: number) => {
  // Nobody counts one and a half issues: an axis of counts marks whole numbers only.
  if (unit !== 'days') return Number.isInteger(value) ? String(value) : '';
  if (value === 0) return '0';
  return value < 1 ? `${Math.round(value * 24)} h` : `${Math.round(value * 10) / 10} d`;
};

/** The line of a bar and the room of the axis under them, in px: Lurt's own sizes. */
const LINE = 36;
const AXIS = 24;

type Line = { key: string; at: number; opens: Opens };
const lineKey = (line: Line) => line.key;

type LinesProps = { opens: ReadonlyMap<string, Opens>; height: number; nameWidth: number; onShow: Show };

/**
 * What Lurt's lying bars don't have, laid over them: a button on each name, for a screen reader and the Tab key, and the
 * value at the end of the line. The pointer goes through to the chart, where a click on a name opens the same issues.
 */
function Lines({ opens, height, nameWidth, onShow }: LinesProps) {
  const lines = useMemo(() => [...opens].map(([key, bar], at): Line => ({ key, at, opens: bar })), [opens]);
  const entries = useEverPresent(lines, lineKey);
  return (
    <ul
      aria-label="Bars"
      // It stands on the bottom, as the legend above the bars opens and closes.
      className="chart-size pointer-events-none absolute inset-x-0 bottom-0 m-0 list-none p-0 text-small"
      style={{ height }}
    >
      {entries.map(({ key, item: { at, opens: bar }, present, added }) => (
        <Presence key={key} present={present} appear={added}>
          <li
            className="chart-glide absolute inset-x-0 flex items-center justify-between"
            style={{ top: at * LINE, height: LINE }}
          >
            <button
              type="button"
              aria-label={`Show the issues of ${bar.whole.heading}`}
              className="h-6 rounded-xs"
              style={{ width: nameWidth - 8 }}
              onClick={() => onShow(bar.whole)}
            />
            <span className="text-text-primary tabular-nums">{bar.value}</span>
          </li>
        </Presence>
      ))}
    </ul>
  );
}

type BarsProps = { result: BarsResult; slice: string; title: string; onShow: Show };

/** Horizontal bars, one per slice; throughput is columns, one per week or month. Lurt's `BarChart`. */
function Bars({ result, slice, title, onShow }: BarsProps) {
  const phone = usePhone();
  const hintId = useId();
  const chart = useMemo(() => barsOf(result), [result]);
  const columns = result.kind === 'columns';
  const height = columns ? undefined : chart.data.length * LINE + AXIS;
  const nameWidth = phone ? 96 : 168;
  const select: BarChartProps['onSelect'] = (datum, _index, series) => {
    const bar = chart.opens.get(datum.key as string);
    // With no series picked (a click beside the bars, `Enter` before the arrows chose one) the whole bar is asked for.
    if (bar) onShow((series && bar.parts.get(series.key)) ?? bar.whole);
  };
  return (
    <div className={cx('relative', !columns && 'pr-16 max-md:pr-14')}>
      <BarChart
        aria-label={title}
        aria-describedby={hintId}
        // Lurt colours by series. A segment under its slice is one bar of the same series, so it is coloured here.
        className="not-forced-colors:[&_[data-chart-bar^='c:']]:bg-label-purple [&_[data-slot=chart-plot]]:cursor-pointer"
        categoryLabel={slice}
        categoryWidth={nameWidth}
        height={height}
        data={chart.data}
        series={chart.series}
        orientation={columns ? 'vertical' : 'horizontal'}
        stacked={chart.stacked}
        formatValue={chart.formatValue}
        formatTick={tick(result.unit)}
        onSelect={select}
      />
      <span id={hintId} className="sr-only">
        Press Enter to show the issues of the bar.
      </span>
      {height !== undefined && <Lines opens={chart.opens} height={height} nameWidth={nameWidth} onShow={onShow} />}
    </div>
  );
}

type NumbersProps = { result: BarsResult; slice: string; caption: string; onShow: Show };

/** The exact numbers, every segment on its own: what the colours and the folded "Other" don't say. */
function NumbersTable({ result, slice, caption, onShow }: NumbersProps) {
  const { rows, segments, unit } = result;
  const value = unit === 'days' ? 'Median' : unit === 'points' ? 'Points' : null;
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  // Medians don't add up to a whole, and an issue with two labels is in two rows: then it is part of what the rows hold.
  const shares = unit !== 'days' && segments.length === 0 && total > 0;
  return (
    <NativeTable variant="simple" density="compact" className="w-full">
      <caption className="sr-only">{caption}, numbers</caption>
      <thead>
        <tr>
          {[
            slice,
            'Issues',
            ...(value ? [value] : []),
            ...(shares ? ['Share'] : []),
            ...segments.map((segment) => segment.name),
          ].map((heading, at) => (
            // Two people can share a name, so the place is the key.
            // biome-ignore lint/suspicious/noArrayIndexKey: the columns are built anew each time
            <NativeTableHead key={at} scope="col" className="whitespace-nowrap">
              {heading}
            </NativeTableHead>
          ))}
        </tr>
      </thead>
      <NativeTableBody>
        {rows.map((row) => (
          <tr key={row.key}>
            <th scope="row" className="whitespace-nowrap text-start font-normal text-text-primary">
              {row.name}
            </th>
            <td className="tabular-nums">
              <button
                type="button"
                aria-label={`Show the issues of ${row.name}: ${row.issues}`}
                className={openable}
                onClick={() => onShow({ slice: row.key, segments: null, heading: row.name })}
              >
                {row.issues}
              </button>
            </td>
            {value && <td className="tabular-nums">{formatValue(row.value, unit)}</td>}
            {shares && (
              <td className="text-text-tertiary tabular-nums">{`${Math.round((row.value / total) * 100)}%`}</td>
            )}
            {segments.map(({ key, name }) => {
              const cell = row.cells.find((each) => each.key === key);
              return (
                <td key={key} className="tabular-nums">
                  {cell ? (
                    <button
                      type="button"
                      className={openable}
                      onClick={() => onShow({ slice: row.key, segments: [key], heading: `${row.name} · ${name}` })}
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
      </NativeTableBody>
    </NativeTable>
  );
}

/** The table behind "Show numbers", where a chart shares its page with others. */
function FoldedNumbers(props: NumbersProps) {
  // The table has a cell for every row and segment, so it is only built once it is asked for. Then it stays, so that
  // it can close with its motion.
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(false);
  return (
    <Collapsible
      className="flex flex-col text-small"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setAsked(true);
      }}
    >
      <CollapsibleTrigger className="max-md:min-h-11">Show numbers</CollapsibleTrigger>
      <CollapsiblePanel>
        {(open || asked) && (
          <div className={cx(insightPanel, 'mt-2 max-h-80 overflow-auto p-2')}>
            <NumbersTable {...props} />
          </div>
        )}
      </CollapsiblePanel>
    </Collapsible>
  );
}

type Figure = { key: string; label: string; figure: string };

const figureKey = (figure: Figure) => figure.key;

/**
 * The numbers above a chart, each in a tile of its own. The ones a measure doesn't have close and open. The four of a
 * time stand in one line, or two and two where a tile is too narrow for that: never three and one.
 */
function Figures({ result }: { result: Pick<BarsResult, 'stats' | 'unit' | 'issues'> & { total?: number } }) {
  const { stats, unit, total, issues } = result;
  const figures = useMemo((): Figure[] => {
    const count = (value: number) => ({ key: 'issues', label: 'Issues', figure: String(value) });
    if (stats) {
      return [
        { key: 'median', label: 'Median', figure: formatValue(stats.median, 'days') },
        { key: 'average', label: 'Average', figure: formatValue(stats.average, 'days') },
        { key: 'p75', label: '75th percentile', figure: formatValue(stats.p75, 'days') },
        count(stats.issues),
      ];
    }
    return unit === 'points'
      ? [{ key: 'points', label: 'Points', figure: String(total) }, count(issues)]
      : [count(issues)];
  }, [stats, unit, total, issues]);
  const entries = useEverPresent(figures, figureKey);
  return (
    <div className="@container">
      <div className="-mr-2 -mb-2 flex flex-wrap">
        {entries.map(({ key, item, present, added }) => (
          <Presence key={key} present={present} appear={added}>
            <div className="motion-item mr-2 pb-2 [--collapse-gap:--spacing(2)]">
              <dl
                className={cx(
                  insightPanel,
                  'm-0 flex w-[calc(50cqw-0.25rem)] flex-col gap-0.5 px-3 py-2 @min-[28rem]:w-[min(8rem,calc(25cqw-0.375rem))]',
                )}
              >
                <dt className="text-small text-text-tertiary">{item.label}</dt>
                <dd className="m-0 text-section text-text-primary tabular-nums">{item.figure}</dd>
              </dl>
            </div>
          </Presence>
        ))}
      </div>
    </div>
  );
}

/** What the chart left out, under it. */
function Notes({ notes }: { notes: readonly string[] }) {
  return (
    <Appear>
      {notes.length > 0 && (
        <div className="motion-fold">
          <div>
            <ul className="m-0 flex list-none flex-col gap-1 px-2 text-small text-text-tertiary">
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Appear>
  );
}

/** A chart with nothing to draw. */
function Nothing() {
  return (
    <div className={cx(insightPanel, 'flex min-h-40 flex-1 items-center justify-center p-4 text-center')}>
      <p className="m-0 text-body text-text-tertiary">No issues to show.</p>
    </div>
  );
}

type Props = {
  result: InsightResult;
  workspace: string;
  /** The name of the slice column of the table ("Assignee", "Week"). */
  slice: string;
  /** The chart's heading: its name, and the table's caption. */
  title: string;
  /** The numbers are shown with the chart, beside it where there is room, instead of behind "Show numbers". */
  numbers?: boolean;
};

/** One chart and its numbers. The bars, the scatter plot and the burn-up are Lurt's charts. */
export function InsightChart({ result, workspace, slice, title, numbers = false }: Props) {
  const [behind, setBehind] = useState<Behind | null>(null);
  const close = useCallback(() => setBehind(null), []);
  const dialog = useKeptDialog(behind);

  return (
    <>
      <ChartBody
        result={result}
        workspace={workspace}
        slice={slice}
        title={title}
        numbers={numbers}
        onShow={setBehind}
      />
      {dialog.target && (result.kind === 'bars' || result.kind === 'columns') && (
        <LazyInsightIssuesDialog
          open={dialog.open}
          workspace={workspace}
          heading={dialog.target.heading}
          unit={result.unit}
          // Read from the result on screen, so a change that arrives while it is open shows.
          issues={recordsBehind(result.records, dialog.target.slice, dialog.target.segments)}
          onClose={close}
        />
      )}
    </>
  );
}

function ChartBody({ result, workspace, slice, title, numbers, onShow }: Props & { onShow: Show }) {
  if (result.kind === 'loading') {
    return (
      <div role="status" className="flex flex-1 flex-col gap-2">
        <span className="px-2 text-small text-text-tertiary">Reading the history…</span>
        <ChartPlaceholder className="flex-1" />
      </div>
    );
  }
  // Each kind of chart is an element of its own, so that one fades in as it takes another's place.
  // It fills its tile, which in a dashboard is as high as the highest of its row: the drawing takes what is left.
  const chart = cx('flex min-w-0 flex-1 flex-col gap-2', stateArrival);
  if (result.kind === 'burnup') {
    const first = result.days[0];
    return (
      <div key="burnup" className={chart}>
        {result.issues === 0 || !first ? (
          <Nothing />
        ) : (
          <div className={cx(insightPanel, 'flex flex-1 flex-col p-3')}>
            <CycleChart
              days={result.days}
              startsOn={first.date}
              endsOn={result.today}
              today={result.today}
              pace={false}
            />
          </div>
        )}
      </div>
    );
  }
  if (result.issues === 0) {
    return (
      <div key="nothing" className={chart}>
        <Nothing />
        <Notes notes={result.notes} />
      </div>
    );
  }
  if (result.kind === 'scatter') {
    return (
      <div key="scatter" className={chart}>
        <Figures result={result} />
        <LazyInsightScatter result={result} workspace={workspace} />
        <Notes notes={result.notes} />
      </div>
    );
  }
  return (
    <div key="bars" className={chart}>
      <Figures result={result} />
      <div className="@container flex-1">
        <div
          className={cx(
            'grid h-full gap-2',
            // A column for every segment needs the whole line: then the table is under the chart.
            numbers && result.segments.length === 0 && '@min-[44rem]:grid-cols-[minmax(0,1fr)_20rem]',
          )}
        >
          <div className={cx(insightPanel, 'p-3')}>
            <Bars result={result} slice={slice} title={title} onShow={onShow} />
          </div>
          {numbers && (
            <div
              className={cx(
                insightPanel,
                'overflow-auto p-2',
                // As high as the chart beside it, its rows as far apart as the bars; it scrolls when it has more of them.
                result.segments.length === 0 &&
                  '@min-[44rem]:h-0 @min-[44rem]:min-h-full [&_:is(td,th)]:h-7.5 [&_:is(td,th)]:py-0! [&_thead_th]:h-7',
              )}
            >
              <NumbersTable result={result} slice={slice} caption={title} onShow={onShow} />
            </div>
          )}
        </div>
      </div>
      <Notes notes={result.notes} />
      {!numbers && <FoldedNumbers result={result} slice={slice} caption={title} onShow={onShow} />}
    </div>
  );
}
