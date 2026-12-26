'use client';

import type { SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { type CSSProperties, type ReactNode, useEffect, useRef } from 'react';
import { cx } from '../lib/cx';
import type { TimelineProject } from '../lib/initiative/select';
import {
  dayNumber,
  type TimelineRange,
  timelinePosition,
  timelineRange,
  timelineTicks,
} from '../lib/initiative/timeline';
import { localDay } from '../lib/issue/due-date';
import { useNow } from '../lib/issue/use-now';
import { dayLabel } from '../lib/project/format';
import { useProjectLabel } from '../lib/project/use-project-label';
import { routes } from '../lib/routes';
import { ProjectGlyph } from './project-icon';

/** The projects under one heading: an initiative's, or those in none. */
export type TimelineSection = { key: string; heading?: ReactNode; projects: TimelineProject[] };

const bars: Record<NonNullable<SyncRow<'project'>['color']>, string> = {
  red: 'bg-label-red',
  blue: 'bg-label-blue',
  purple: 'bg-label-purple',
  orange: 'bg-label-orange',
  green: 'bg-label-green',
};

/**
 * The width of the names' column and the least width of one mark of the axis. A phone has neither: each name stands
 * over its own line of the axis, which fits the screen.
 */
const NAMES = 240;
const TICK = 88;

type Axis = { range: TimelineRange; ticks: { day: number; label: string }[]; today: number };

/**
 * A time axis with a bar per project, from its start date to its target date, and a mark per milestone with a date
 * (#709). The drawing is for the eye; each row also says its dates and milestones in words. It reads the local copy.
 */
export function Timeline({ workspace, sections }: { workspace: string; sections: readonly TimelineSection[] }) {
  const today = localDay(useNow());
  const dates = sections.flatMap((section) =>
    section.projects.flatMap(({ project, milestones }) =>
      [project.start_date, project.target_date, ...milestones.map((milestone) => milestone.target_date)].filter(
        (date): date is string => date !== null,
      ),
    ),
  );
  const range = timelineRange(dates, today);
  const axis: Axis = { range, ticks: timelineTicks(range), today: dayNumber(today) };
  // Under group bands the names start 16 px in, as their labels do; else only the focus ring needs its 4 px.
  const grouped = sections.some((section) => section.heading);
  const inset = grouped ? 'md:pl-16 max-md:pl-16' : 'pl-4 max-md:pl-16';
  // A phone's axis is as wide as the screen, so it names only as many marks as have room.
  const nameEvery = Math.ceil(axis.ticks.length / 4);
  const region = useRef<HTMLElement>(null);

  // A long axis opens with today in sight, a third of the way in.
  // Not on every render: `range` is a new object each time, and its two ends say when it really changed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    const box = region.current;
    if (!box || box.scrollWidth <= box.clientWidth) return;
    const lane = box.scrollWidth - NAMES;
    const at = (timelinePosition(dayNumber(today), range) / 100) * lane;
    box.scrollLeft = Math.max(0, at - (box.clientWidth - NAMES) / 3);
  }, [today, range.start, range.end]);

  return (
    // Keyboard users scroll it too: a region that scrolls takes focus (accessibility.md).
    // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
    <section ref={region} aria-label="Timeline" tabIndex={0} className="relative overflow-x-auto outline-offset-2">
      <div
        className="md:min-w-(--timeline-width)"
        style={{ '--timeline-width': `${NAMES + axis.ticks.length * TICK}px` } as CSSProperties}
      >
        <div aria-hidden className="flex h-44 border-border-default border-b">
          <div className="sticky left-0 z-10 shrink-0 bg-surface-panel max-md:hidden" style={{ width: NAMES }} />
          <div className="relative flex-1 max-md:mx-16">
            {axis.ticks.map((tick, index) => (
              <span
                key={tick.day}
                className={cx(
                  'absolute top-2 whitespace-nowrap pl-4 text-small text-text-tertiary',
                  index % nameEvery !== 0 && 'max-md:hidden',
                )}
                style={{ left: `${timelinePosition(tick.day, range)}%` }}
              >
                {tick.label}
              </span>
            ))}
            <span
              className="absolute bottom-4 -translate-x-1/2 whitespace-nowrap rounded-full bg-surface-chip px-6 text-micro text-accent-text"
              style={{ left: `${timelinePosition(axis.today + 0.5, range)}%` }}
            >
              Today
            </span>
          </div>
        </div>
        {sections.map((section) => (
          <div key={section.key}>
            {section.heading}
            <ul>
              {section.projects.map((entry) => (
                <Row key={entry.project.id} workspace={workspace} axis={axis} inset={inset} {...entry} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function datesSentence({ start_date: start, target_date: end }: SyncRow<'project'>): string {
  if (start && end) return `${dayLabel(start)} – ${dayLabel(end)}`;
  if (start) return `Starts ${dayLabel(start)}`;
  if (end) return `Target ${dayLabel(end)}`;
  return 'Unscheduled';
}

function Row({
  workspace,
  project,
  milestones,
  axis,
  inset,
}: TimelineProject & { workspace: string; axis: Axis; inset: string }) {
  const { range } = axis;
  const label = useProjectLabel()(project);
  const at = (day: number) => `${timelinePosition(day, range)}%`;
  const from = project.start_date ?? project.target_date;
  const to = project.target_date ?? project.start_date;
  const color = project.color ? bars[project.color] : 'bg-text-tertiary';
  const single = !project.start_date || !project.target_date;
  // A project with nothing to draw takes one line.
  const bare = !from && !milestones.some((milestone) => milestone.target_date);
  return (
    <li className="flex min-h-40 border-border-default border-b max-md:flex-col">
      <div
        className={cx(
          'sticky left-0 z-10 flex shrink-0 flex-col justify-center gap-2 bg-surface-panel py-8 pr-12 md:w-(--names) max-md:pb-4',
          bare && 'max-md:pb-8',
          inset,
        )}
        style={{ '--names': `${NAMES}px` } as CSSProperties}
      >
        <Link
          href={routes.projectOverview(workspace, project.prefix)}
          // The ring inside a box 4 px wider than the text: the scroll box would cut one drawn outside.
          className="touch-target -mx-4 flex items-center gap-8 rounded-4 px-4 text-body text-text-primary -outline-offset-2 hover:underline"
        >
          <ProjectGlyph project={project} />
          <span className="truncate">{label}</span>
        </Link>
        <span className="text-small text-text-tertiary">{datesSentence(project)}</span>
        {milestones.length > 0 && (
          <>
            {/* The names of the diamonds, for the eye; a screen reader hears the sentence below. */}
            <span aria-hidden className="flex flex-wrap gap-x-12 text-small text-text-secondary">
              {milestones.map((milestone) => (
                <span key={milestone.id} className="flex min-w-0 items-center gap-6">
                  <span className="size-6 shrink-0 rotate-45 border border-text-primary" />
                  <span className="truncate">{milestone.name}</span>
                </span>
              ))}
            </span>
            <span className="sr-only">
              Milestones: {milestones.map((m) => `${m.name}, ${dayLabel(m.target_date) ?? 'no date'}`).join('; ')}
            </span>
          </>
        )}
      </div>
      <div
        aria-hidden
        className={cx('relative flex-1 max-md:mx-16 max-md:h-32 max-md:flex-none', bare && 'max-md:hidden')}
      >
        {axis.ticks.map((tick) => (
          <span
            key={tick.day}
            className="absolute inset-y-0 border-border-default border-l"
            style={{ left: at(tick.day) }}
          />
        ))}
        <span className="absolute inset-y-0 border-accent-focus border-l" style={{ left: at(axis.today + 0.5) }} />
        {from && to && (
          <span
            data-mark={single ? 'point' : 'bar'}
            title={`${label}, ${datesSentence(project)}`}
            className={cx(
              'absolute top-1/2 h-16 min-w-16 -translate-y-1/2 rounded-6 forced-color-adjust-none hover:brightness-110',
              color,
              single && 'w-16 rounded-full',
            )}
            style={{
              left: at(dayNumber(from)),
              // The target day is the last day of the bar, not the first one after it.
              ...(!single && {
                width: `${timelinePosition(dayNumber(to) + 1, range) - timelinePosition(dayNumber(from), range)}%`,
              }),
            }}
          />
        )}
        {milestones.map(
          (milestone) =>
            milestone.target_date && (
              <span
                key={milestone.id}
                data-mark="milestone"
                title={`${milestone.name}, ${dayLabel(milestone.target_date)}`}
                className="absolute top-1/2 size-12 -translate-1/2 rotate-45 border border-text-primary bg-surface-panel"
                style={{ left: at(dayNumber(milestone.target_date) + 0.5) }}
              />
            ),
        )}
      </div>
    </li>
  );
}
