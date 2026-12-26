'use client';

import { daysBetween, hasIssueNumber } from '@thrustq/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type KeyboardEvent, type PointerEvent, useState } from 'react';
import { cx } from '../lib/cx';
import { shortDate } from '../lib/cycle/cycles';
import { formatDays, type ScatterResult } from '../lib/insights/select';
import { issueKey } from '../lib/issue/issue-key';
import { routes } from '../lib/routes';
import { useQuery } from '../lib/store';
import { ChartTip } from './chart-tip';

/** Where a day is between the first and the last of the axis, 0 to 100. */
const across = (date: string, from: string, span: number) =>
  span === 0 ? 50 : (Math.max(0, daysBetween(from, date)) / span) * 100;

/**
 * One dot per issue (#777): the day across, its number of days up, with the median and the 75th percentile as rules.
 * The pointer picks the nearest dot and a click holds it, so the pointer can leave for the link; a click on the held
 * dot lets it go. The arrow keys walk the dots by date; the picked issue is named below, and `Enter` opens it. Drawn
 * with boxes, as the bars are.
 */
export function InsightScatter({ result, workspace }: { result: ScatterResult; workspace: string }) {
  // By id, not by place: a change that syncs in must not move the pick to another issue.
  const [picked, setPicked] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  // The pointer is over the plot, or it has the keyboard: the picked dot is named beside it.
  const [over, setOver] = useState(false);
  const router = useRouter();
  const points = result.drawn;
  const latest = points.length - 1;
  const found = points.findIndex((each) => each.id === picked);
  const index = found === -1 ? latest : found;
  const point = points[index];
  const issue = useQuery(`insight-point:${point?.id}`, (query) => {
    const row = point && query.row('issue', point.id);
    const project = row && query.row('project', row.project_id);
    if (!row || !project) return null;
    const key = issueKey(project.prefix, row);
    // An issue made offline has no number yet: its address is its id, as in the lists.
    return { key, title: row.title, address: hasIssueNumber(row) ? key : row.id };
  });
  if (!point) return null;

  const span = Math.max(0, daysBetween(result.from, result.to));
  // The rules are of every issue, so they can lie above the dots that are drawn.
  const top = Math.max(...points.map((each) => each.value), result.stats.p75, Number.MIN_VALUE);
  const up = (value: number) => (value / top) * 100;
  const today = result.to;
  const read = `${issue?.key ?? ''} ${issue?.title ?? ''}: ${formatDays(point.value)}, ${shortDate(point.date, today)}${
    point.segment ? `, ${point.segment}` : ''
  }`;

  const choose = (at: number) => setPicked(points[at]?.id ?? null);

  const under = (event: PointerEvent<HTMLDivElement>): number | null => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return null;
    const x = ((event.clientX - box.left) / box.width) * 100;
    const y = ((box.bottom - event.clientY) / box.height) * 100;
    let nearest = 0;
    let best = Number.POSITIVE_INFINITY;
    for (const [at, each] of points.entries()) {
      // In pixels, so a wide chart doesn't count a step across for less than one up.
      const distance = Math.hypot(
        ((across(each.date, result.from, span) - x) * box.width) / 100,
        ((up(each.value) - y) * box.height) / 100,
      );
      if (distance < best) [nearest, best] = [at, distance];
    }
    return nearest;
  };

  // A drag still walks the dots while one is held: that is how a finger reads them.
  const hover = (event: PointerEvent<HTMLDivElement>) => {
    if (held && !(event.buttons > 0)) return;
    const at = under(event);
    if (at !== null) choose(at);
  };

  const press = (event: PointerEvent<HTMLDivElement>) => {
    const at = under(event);
    if (at === null) return;
    setHeld(!(held && at === index));
    choose(at);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // With a modifier the keys are the browser's: back, forward, the top of the page.
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Enter' && issue) {
      event.preventDefault();
      router.push(routes.issue(workspace, issue.address));
      return;
    }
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
    choose(Math.max(0, Math.min(latest, next)));
  };

  return (
    <figure className="m-0 flex flex-col gap-8">
      <div className="flex gap-8">
        <div aria-hidden className="flex flex-col justify-between text-small text-text-tertiary tabular-nums">
          <span>{formatDays(top)}</span>
          <span>0</span>
        </div>
        {/* A slider over the issues: the arrow keys move it, and its value reads the issue out. */}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Scatter plot, issue by issue"
          aria-valuemin={0}
          aria-valuemax={latest}
          aria-valuenow={index}
          aria-valuetext={read}
          className="min-w-0 flex-1 touch-pan-y rounded-4 px-4 py-4 outline-offset-4"
          onPointerMove={hover}
          onPointerDown={press}
          onKeyDown={onKeyDown}
          onPointerEnter={() => setOver(true)}
          onPointerLeave={() => setOver(false)}
          onFocus={() => setOver(true)}
          onBlur={() => setOver(false)}
        >
          <div aria-hidden className="relative h-192 animate-chart-reveal border-border-default border-b">
            {[
              ['median', result.stats.median],
              ['p75', result.stats.p75],
            ].map(([name, value]) => (
              <span
                key={name}
                data-rule={name}
                className="absolute inset-x-0 border-border-input border-t border-dashed"
                style={{ bottom: `${up(value as number)}%` }}
              />
            ))}
            {points.map((each, at) => (
              <span
                key={each.id}
                data-point={each.id}
                className={cx(
                  'absolute size-8 -translate-x-1/2 translate-y-1/2 rounded-full ring-1 ring-surface-raised',
                  each.color,
                  at === index && 'z-10 outline-2 outline-text-primary outline-solid',
                )}
                style={{ left: `${across(each.date, result.from, span)}%`, bottom: `${up(each.value)}%` }}
              />
            ))}
            {over && issue && (
              <span className="absolute inset-x-0 h-0" style={{ bottom: `${up(point.value)}%` }}>
                <ChartTip
                  x={across(point.date, result.from, span)}
                  title={`${issue.key} ${issue.title}`}
                  note={`${formatDays(point.value)} · ${shortDate(point.date, today)}`}
                />
              </span>
            )}
          </div>
        </div>
      </div>
      <div aria-hidden className="flex gap-8 text-small text-text-tertiary tabular-nums">
        {/* As wide as the y labels, so the first date starts where the plot does. */}
        <span className="invisible h-0">{formatDays(top)}</span>
        <span className="flex min-w-0 flex-1 justify-between px-4">
          <span>{shortDate(result.from, today)}</span>
          <span>{shortDate(result.to, today)}</span>
        </span>
      </div>
      <figcaption className="flex flex-col gap-2 text-small">
        {issue && (
          <span className="flex min-w-0 flex-wrap items-center gap-x-8 gap-y-2">
            <Link
              href={routes.issue(workspace, issue.address)}
              className="min-w-0 truncate rounded-4 text-text-primary underline underline-offset-2 max-md:min-h-44"
            >
              {issue.key} {issue.title}
            </Link>
            <span className="text-text-secondary tabular-nums">
              {formatDays(point.value)} · {shortDate(point.date, today)}
              {point.segment ? ` · ${point.segment}` : ''}
            </span>
          </span>
        )}
        <span className="text-text-tertiary">
          Dashed: the median ({formatDays(result.stats.median)}) and the 75th percentile ({formatDays(result.stats.p75)}
          ).
          {result.points.length > points.length &&
            ` The ${result.kept} ${points.length} of ${result.points.length} issues are drawn.`}
        </span>
      </figcaption>
    </figure>
  );
}
