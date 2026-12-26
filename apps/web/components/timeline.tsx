'use client';

import type { SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { type CSSProperties, Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import type { TimelineProject } from '../lib/initiative/select';
import {
  dayNumber,
  type PlacedMilestone,
  placeMilestones,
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
import { buttonBase, buttonTones } from './button';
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

/** A phone's axis, about, until it is measured: the screen without its insets. */
const PHONE_LANE = 326;
/** A row without milestones, and each line of milestones under a bar. */
const LANE = 40;
const MILESTONE_LINE = 20;
/** Where the bar and the first line of milestones lie in a row that has milestones. */
const BAR = 18;
const FIRST_MILESTONE = 38;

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
  // Under group bands the names start 16 px in, as their labels do. Else the timeline is in a card with its own
  // padding, and 8 px put the names where the rows of the card over it start.
  const grouped = sections.some((section) => section.heading);
  const inset = grouped ? 'pl-16' : 'pl-8 max-md:pl-16';
  // A phone's axis is as wide as the screen: only as many month names as have room, the year on the first and each
  // January while there are few.
  const nameEvery = Math.ceil(axis.ticks.length / 12);
  const withYear = axis.ticks.length <= 6;
  const shortName = (label: string, first: boolean) => {
    const [month, year = ''] = label.split(' ');
    return withYear && (first || month === 'Jan') ? `${month} ’${year.slice(2)}` : month;
  };
  // Milestones are placed by the axis's own width, so their names can't meet on a window of any size.
  const phone = usePhone();
  const axisBox = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(0);
  const lane = measured || (phone ? PHONE_LANE : Math.max(700, axis.ticks.length * TICK));
  useEffect(() => {
    const box = axisBox.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setMeasured(box.clientWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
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
    // The names' column and the milestones' names cover what passes under them with the colour of whatever the
    // timeline stands on, a page or a card: `bg-inherit` hands it down from here.
    <section
      ref={region}
      aria-label="Timeline"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
      tabIndex={0}
      className="relative overflow-x-auto bg-inherit outline-offset-2"
    >
      <div
        className="bg-inherit md:min-w-(--timeline-width)"
        style={{ '--timeline-width': `${NAMES + axis.ticks.length * TICK}px` } as CSSProperties}
      >
        <div aria-hidden className="flex h-44 border-border-default border-b bg-inherit">
          <div className="sticky left-0 z-10 shrink-0 bg-inherit max-md:hidden" style={{ width: NAMES }} />
          <div ref={axisBox} className="relative flex-1 max-md:mx-16">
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
                <span className="md:hidden">{shortName(tick.label, index === 0)}</span>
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
          <div key={section.key} className="bg-inherit">
            {section.heading}
            <ul className="bg-inherit">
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

/**
 * A name's place. Beside its diamond it is tied to the diamond, so the estimate of its width leaves no hole between
 * them; below, it is centred where it was reckoned. 2 px of the room beside a diamond are the name's own padding.
 */
function nameAt({ side, at, from, width, line }: PlacedMilestone, lane: number): CSSProperties {
  const top = FIRST_MILESTONE + line * MILESTONE_LINE;
  if (side === 'below') return { top: top + MILESTONE_LINE, left: `${((from + width / 2) / lane) * 100}%` };
  const diamond = (at / lane) * 100;
  return side === 'right'
    ? { top, left: `calc(${diamond}% + ${from - at - 2}px)` }
    : { top, right: `calc(${100 - diamond}% + ${at - from - width - 2}px)` };
}

/** "Set dates" of an unscheduled project: a link drawn as the small secondary button, as other row actions are. */
const setDates = cx(
  'touch-target',
  buttonBase,
  buttonTones.secondary.enabled,
  'h-button-sm px-8 max-md:min-h-36 max-md:px-12',
);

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
  const marks = placeMilestones(milestones, range, lane, axis.today);
  const undated = milestones.filter((milestone) => !milestone.target_date);
  // Without milestones the bar is in the middle of its row; with them it is on top, and they have their lines under it.
  const barAt = marks.lines > 0 ? BAR : '50%';
  return (
    <li className="flex min-h-40 border-border-default border-b bg-inherit max-md:flex-col">
      <div
        className={cx(
          'sticky left-0 z-10 flex shrink-0 flex-col justify-center gap-2 bg-inherit pr-12 md:w-(--names)',
          bare ? 'py-4' : 'py-8 max-md:pb-4',
          inset,
        )}
        style={{ '--names': `${NAMES}px` } as CSSProperties}
      >
        <div className={cx('flex items-center gap-8', !from && 'min-h-24 max-md:min-h-36')}>
          <Link
            href={routes.projectOverview(workspace, project.prefix)}
            // The ring inside a box 4 px wider than the text: the scroll box would cut one drawn outside.
            className="touch-target -mx-4 flex min-w-0 flex-1 items-center gap-8 rounded-4 px-4 text-body text-text-primary -outline-offset-2"
          >
            <ProjectGlyph project={project} />
            <span className="truncate" title={label}>
              {label}
            </span>
          </Link>
          {/* Where the dates are set: an empty lane says nothing about that by itself. */}
          {!from && (
            <Link
              href={routes.projectOverview(workspace, project.prefix)}
              aria-label={`Set dates for ${label}`}
              className={setDates}
            >
              Set dates
            </Link>
          )}
        </div>
        {/* A row with nothing to draw keeps to one line; its button says what is missing. */}
        <span className={bare ? 'sr-only' : 'text-small text-text-tertiary'}>{datesSentence(project)}</span>
        {milestones.length > 0 && (
          <>
            {/* The names stand beside their diamonds; one without a date has none, so it is named here. */}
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
        className={cx('relative flex-1 bg-inherit max-md:mx-16 max-md:flex-none', bare && 'max-md:hidden')}
        style={{ minHeight: marks.lines > 0 ? FIRST_MILESTONE - 6 + marks.lines * MILESTONE_LINE : LANE }}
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
              top: barAt,
              left: at(dayNumber(from)),
              // The target day is the last day of the bar, not the first one after it.
              ...(!single && {
                width: `${timelinePosition(dayNumber(to) + 1, range) - timelinePosition(dayNumber(from), range)}%`,
              }),
            }}
          />
        )}
        {marks.placed.map((milestone) => {
          const x = at(dayNumber(milestone.date) + 0.5);
          const top = FIRST_MILESTONE + milestone.line * MILESTONE_LINE;
          return (
            <Fragment key={milestone.id}>
              <span
                data-mark="milestone"
                title={`${milestone.name}, ${dayLabel(milestone.date)}`}
                className={cx('absolute size-8 -translate-1/2 rotate-45 forced-color-adjust-none', color)}
                style={{ top, left: x }}
              />
              {/* On the surface's own colour, so a month's line stops short of it. */}
              <span
                className={cx(
                  'absolute -translate-y-1/2 truncate whitespace-nowrap bg-inherit px-2 text-small text-text-secondary',
                  milestone.side === 'below' && '-translate-x-1/2',
                )}
                style={{ maxWidth: milestone.width, ...nameAt(milestone, lane) }}
              >
                {milestone.name}
              </span>
            </Fragment>
          );
        })}
      </div>
    </li>
  );
}
