'use client';

import { ScatterChart } from '@lurtia/lurt';
import { addDays, daysBetween, hasIssueNumber } from '@thrustq/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type KeyboardEvent, useState } from 'react';
import { cx } from '../lib/cx';
import { shortDate } from '../lib/cycle/cycles';
import { cssColor, formatDays, type ScatterResult } from '../lib/insights/select';
import { issueKey } from '../lib/issue/issue-key';
import { routes } from '../lib/routes';
import { useQuery } from '../lib/store';
import { insightPanel } from './insight-tile';

/** The keys that walk the dots, and let a held one go. */
const WALKING = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'Escape',
]);

/** A title in a tooltip, which takes the width of its longest line. */
const clip = (text: string) => (text.length > 48 ? `${text.slice(0, 47)}…` : text);

/**
 * Where the pointer and the keyboard are among the dots, by id and not by place: a change that syncs in must not move
 * the pick to another issue. `active` has the tooltip, `shown` is named under the chart, and a `held` dot stays both.
 */
type Pick = { active: string | null; shown: string | null; held: boolean };

/**
 * One dot per issue (#777): the day across, its number of days up, with the median and the 75th percentile as rules.
 * Lurt's `ScatterChart`. The pointer picks the nearest dot and a click holds it, so the pointer can leave for the link
 * under the chart; a click on the held dot lets it go. The arrow keys walk the dots by date and `Enter` opens one.
 */
export function InsightScatter({ result, workspace }: { result: ScatterResult; workspace: string }) {
  const [pick, setPick] = useState<Pick>({ active: null, shown: null, held: false });
  const router = useRouter();
  const points = result.drawn;
  const issues = useQuery(`insight-points:${points.map((each) => each.id).join(',')}`, (query) => {
    const named = new Map<string, { key: string; title: string; address: string }>();
    for (const { id } of points) {
      const row = query.row('issue', id);
      const project = row && query.row('project', row.project_id);
      if (!row || !project) continue;
      const key = issueKey(project.prefix, row);
      // An issue made offline has no number yet: its address is its id, as in the lists.
      named.set(id, { key, title: row.title, address: hasIssueNumber(row) ? key : row.id });
    }
    return named;
  });

  const today = result.to;
  const span = Math.max(0, daysBetween(result.from, result.to));
  const day = (at: number) => shortDate(addDays(result.from, Math.round(at)), today);
  const held = () => setPick((now) => (now.held ? { ...now, held: false } : now));

  const at = points.findIndex((each) => each.id === pick.active);
  const point = points.find((each) => each.id === pick.shown);
  const issue = point && issues.get(point.id);

  const { median, p75 } = result.stats;
  const most = Math.max(Number.MIN_VALUE, p75, ...points.map((each) => each.value));
  // Two rules closer than a line of text share the name above the upper one.
  const close = (p75 - median) / most < 0.08;

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    // With a modifier the keys are the browser's: back, forward, the top of the page.
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Enter' && issue) {
      event.preventDefault();
      event.stopPropagation();
      router.push(routes.issue(workspace, issue.address));
    } else if (WALKING.has(event.key)) held();
  };

  return (
    <figure className={cx(insightPanel, 'm-0 flex flex-1 flex-col gap-2 p-3')}>
      <ScatterChart
        aria-label="Scatter plot, issue by issue"
        // Lurt rings every dot in the surface's colour, and on a plot this dense each ring paints out the dot before
        // it. Only the picked dot keeps its ring.
        className="[&_[data-chart-point]]:bg-clip-padding [&_[data-chart-point]:not([data-active])]:border-transparent"
        points={points.map((each) => {
          const named = issues.get(each.id);
          return {
            key: each.id,
            x: Math.max(0, daysBetween(result.from, each.date)),
            y: each.value,
            label: named ? clip(`${named.key} ${named.title}`) : 'Issue',
            series: each.color,
          };
        })}
        series={
          result.series.length > 0
            ? result.series.map((each) => ({ key: each.color, name: each.name, color: cssColor(each.color) }))
            : undefined
        }
        references={[
          { key: 'median', value: median, label: close ? '' : 'Median' },
          { key: 'p75', value: p75, label: close ? 'Median and 75th percentile' : '75th percentile' },
        ]}
        xLabel="Date"
        yLabel="Time"
        formatX={day}
        xTicks={[...new Set([0, 1, 2, 3].map((part) => Math.round((span * part) / 3)))]}
        formatValue={formatDays}
        formatTick={(value) => {
          if (value === 0) return '0';
          return value < 1 ? `${Math.round(value * 24)} h` : `${Math.round(value * 10) / 10} d`;
        }}
        activeIndex={at === -1 ? null : at}
        onActiveIndexChange={(next) => {
          const id = next === null ? null : (points[next]?.id ?? null);
          setPick((now) => (now.held ? now : { active: id, shown: id ?? now.shown, held: false }));
        }}
        onSelect={(chosen) =>
          setPick((now) => ({
            active: chosen.key,
            shown: chosen.key,
            held: !(now.held && now.shown === chosen.key),
          }))
        }
        onKeyDownCapture={keys}
        // A drag still walks the dots while one is held: that is how a finger reads them.
        onPointerMoveCapture={(event) => {
          if (event.buttons > 0) held();
        }}
      />
      <figcaption className="flex flex-col gap-0.5 text-small">
        <span className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 max-md:min-h-11">
          {point && issue ? (
            <>
              <Link
                href={routes.issue(workspace, issue.address)}
                className="min-w-0 max-w-full truncate rounded-xs text-text-primary underline underline-offset-2 max-md:min-h-11 max-md:py-3"
              >
                {issue.key} {issue.title}
              </Link>
              <span className="text-text-secondary tabular-nums">
                {formatDays(point.value)} · {shortDate(point.date, today)}
                {point.segment ? ` · ${point.segment}` : ''}
              </span>
            </>
          ) : (
            <span className="text-text-tertiary">Pick a dot to see its issue.</span>
          )}
        </span>
        {result.points.length > points.length && (
          <span className="text-text-tertiary">
            The {result.kept} {points.length} of {result.points.length} issues are drawn.
          </span>
        )}
      </figcaption>
    </figure>
  );
}
