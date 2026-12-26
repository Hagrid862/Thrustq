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
import { usePhone } from '../lib/use-phone';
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

/** A phone's axis, about: the screen without its insets. */
const PHONE_LANE = 358;
/** A row's line of the axis, and each further line of milestone names under it. */
const LANE = 40;
const NAME_LINE = 16;

type Placed = { id: string; name: string; date: string; line: number; before: boolean };

/**
 * Where each milestone's name goes: under its diamond, on the first line where it doesn't run into the one before. Near
 * the right end it stands to the left of its diamond. Widths are estimated from the letters, which is near enough for
 * names not to lie on each other.
 */
function placeNames(
  milestones: TimelineProject['milestones'],
  range: TimelineRange,
  lane: number,
): { placed: Placed[]; lines: number } {
  const ends: number[] = [];
  const placed = milestones
    .flatMap((milestone) =>
      milestone.target_date ? [{ id: milestone.id, name: milestone.name, date: milestone.target_date }] : [],
    )
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((milestone) => {
      const x = (timelinePosition(dayNumber(milestone.date) + 0.5, range) / 100) * lane;
      const width = Math.min(160, milestone.name.length * 6.5);
      const before = x + width > lane;
      const start = before ? x - width : x;
      let line = ends.findIndex((end) => end + 8 < start);
      if (line === -1) line = ends.length;
      ends[line] = before ? x : x + width;
      return { ...milestone, line, before };
    });
  return { placed, lines: ends.length };
}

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
  // A phone's axis is as wide as the screen: month names without their year, and only as many as have room.
  const nameEvery = Math.ceil(axis.ticks.length / 12);
  const phone = usePhone();
  const lane = phone ? PHONE_LANE : Math.max(700, axis.ticks.length * TICK);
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
                <span className="max-md:hidden">{tick.label}</span>
                <span className="md:hidden">{tick.label.split(' ')[0]}</span>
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
                <Row key={entry.project.id} workspace={workspace} axis={axis} inset={inset} lane={lane} {...entry} />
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
  lane,
}: TimelineProject & { workspace: string; axis: Axis; inset: string; lane: number }) {
  const { range } = axis;
  const label = useProjectLabel()(project);
  const at = (day: number) => `${timelinePosition(day, range)}%`;
  const from = project.start_date ?? project.target_date;
  const to = project.target_date ?? project.start_date;
  const color = project.color ? bars[project.color] : 'bg-text-tertiary';
  const single = !project.start_date || !project.target_date;
  // A project with nothing to draw takes one line.
  const bare = !from && !milestones.some((milestone) => milestone.target_date);
  const names = placeNames(milestones, range, lane);
  const undated = milestones.filter((milestone) => !milestone.target_date);
  // The bar and the diamonds lie on one line, the middle of a row without milestones, the names under it.
  const middle = LANE / 2;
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
          className="touch-target -mx-4 flex items-center gap-8 rounded-4 px-4 text-body text-text-primary -outline-offset-2"
        >
          <ProjectGlyph project={project} />
          <span className="truncate">{label}</span>
        </Link>
        <span className="text-small text-text-tertiary">
          {from ? (
            datesSentence(project)
          ) : (
            // Where the dates are set: an empty lane says nothing about that by itself.
            <>
              <span>{datesSentence(project)}</span>
              {' · '}
              <Link
                href={routes.projectOverview(workspace, project.prefix)}
                aria-label={`Set dates for ${label}`}
                className="touch-target rounded-4 text-accent-text underline underline-offset-2"
              >
                Set dates
              </Link>
            </>
          )}
        </span>
        {milestones.length > 0 && (
          <>
            {/* The names stand under their diamonds; one without a date has none, so it is named here. */}
            {undated.length > 0 && (
              <span aria-hidden className="truncate text-small text-text-secondary">
                No date: {undated.map((milestone) => milestone.name).join(', ')}
              </span>
            )}
            <span className="sr-only">
              Milestones: {milestones.map((m) => `${m.name}, ${dayLabel(m.target_date) ?? 'no date'}`).join('; ')}
            </span>
          </>
        )}
      </div>
      <div
        aria-hidden
        className={cx('relative flex-1 max-md:mx-16 max-md:flex-none', bare && 'max-md:hidden')}
        style={{ minHeight: LANE + names.lines * NAME_LINE }}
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
              // Soft, so the names and the diamonds are what reads.
              'absolute h-12 min-w-12 -translate-y-1/2 rounded-full opacity-60 forced-color-adjust-none hover:opacity-100 forced-colors:opacity-100',
              color,
              single && 'w-12',
            )}
            style={{
              top: middle,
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
                className="absolute size-12 -translate-1/2 rotate-45 border border-text-primary bg-surface-panel"
                style={{ top: middle, left: at(dayNumber(milestone.target_date) + 0.5) }}
              />
            ),
        )}
        {names.placed.map((milestone) => (
          <span
            key={milestone.id}
            className={cx(
              'absolute max-w-160 truncate whitespace-nowrap text-small text-text-secondary',
              milestone.before && '-translate-x-full',
            )}
            style={{
              top: middle + 8 + milestone.line * NAME_LINE,
              left: at(dayNumber(milestone.date) + 0.5),
            }}
          >
            {milestone.name}
          </span>
        ))}
      </div>
    </li>
  );
}
