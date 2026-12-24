'use client';

import { daysBetween } from '@thrustq/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type KeyboardEvent, type PointerEvent, useState } from 'react';
import { cx } from '../lib/cx';
import { shortDate } from '../lib/cycle/cycles';
import { formatDays, type ScatterResult } from '../lib/insights/select';
import { issueKey } from '../lib/issue/issue-key';
import { routes } from '../lib/routes';
import { useQuery } from '../lib/store';

/** Past this many dots they are one smear and slow to draw: the latest ones are kept. */
export const SCATTER_MAX = 1_500;

/** Where a day is between the first and the last of the axis, 0 to 100. */
const across = (date: string, from: string, span: number) =>
  span === 0 ? 50 : (Math.max(0, daysBetween(from, date)) / span) * 100;

/**
 * One dot per issue (#777): the day across, its number of days up, with the median and the 75th percentile as rules.
 * The pointer picks the nearest dot and the arrow keys walk them by date; the picked issue is named below, and `Enter`
 * opens it. Drawn with boxes, as the bars are.
 */
export function InsightScatter({ result, workspace }: { result: ScatterResult; workspace: string }) {
  const [picked, setPicked] = useState<number | null>(null);
  const router = useRouter();
  const points = result.points.slice(-SCATTER_MAX);
  const latest = points.length - 1;
  const index = picked === null ? latest : Math.min(picked, latest);
  const point = points[index];
  const issue = useQuery(`insight-point:${point?.id}`, (query) => {
    const row = point && query.row('issue', point.id);
    const project = row && query.row('project', row.project_id);
    return row && project ? { key: issueKey(project.prefix, row), title: row.title } : null;
  });
  if (!point) return null;

  const span = Math.max(0, daysBetween(result.from, result.to));
  const top = Math.max(...points.map((each) => each.value), Number.MIN_VALUE);
  const up = (value: number) => (value / top) * 100;
  const today = result.to;
  const read = `${issue?.key ?? ''} ${issue?.title ?? ''}: ${formatDays(point.value)}, ${shortDate(point.date, today)}${
    point.segment ? `, ${point.segment}` : ''
  }`;

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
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
    setPicked(nearest);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' && issue) {
      event.preventDefault();
      router.push(routes.issue(workspace, issue.key));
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
    setPicked(Math.max(0, Math.min(latest, next)));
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
          onPointerMove={pick}
          onPointerDown={pick}
          onKeyDown={onKeyDown}
        >
          <div aria-hidden className="relative h-192 border-border-default border-b">
            {[
              ['median', result.stats.median],
              ['p75', result.stats.p75],
            ].map(([name, value]) => (
              <span
                key={name}
                data-rule={name}
                className="absolute inset-x-0 border-border-strong border-t border-dashed"
                style={{ bottom: `${up(value as number)}%` }}
              />
            ))}
            {points.map((each, at) => (
              <span
                key={each.id}
                data-point={each.id}
                className={cx(
                  'absolute size-8 -translate-x-1/2 translate-y-1/2 rounded-full',
                  each.color,
                  at === index && 'z-10 outline-2 outline-text-primary outline-solid',
                )}
                style={{ left: `${across(each.date, result.from, span)}%`, bottom: `${up(each.value)}%` }}
              />
            ))}
          </div>
        </div>
      </div>
      <div aria-hidden className="flex justify-between pl-16 text-small text-text-tertiary">
        <span>{shortDate(result.from, today)}</span>
        <span>{shortDate(result.to, today)}</span>
      </div>
      <figcaption className="flex flex-col gap-2 text-small">
        {issue && (
          <span className="flex min-w-0 flex-wrap items-center gap-x-8 gap-y-2">
            <Link
              href={routes.issue(workspace, issue.key)}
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
            ` The latest ${SCATTER_MAX} of ${result.points.length} issues are drawn.`}
        </span>
      </figcaption>
    </figure>
  );
}
