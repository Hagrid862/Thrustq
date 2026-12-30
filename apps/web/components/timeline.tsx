'use client';

import type { SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { type ReactNode, useRef } from 'react';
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
import { useListMotion } from '../lib/list/use-list-motion';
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

/** The least width of one mark of the axis, in px. The names' column is narrower on a phone. */
const TICK = 88;
/** The same for an axis that must fit: a label still has its place. */
const FIT_TICK = 66;
const names = 'sticky left-0 z-10 w-(--names) shrink-0';
/** A bar or a mark that moves eases to its place, and one that comes grows or fades in. */
const barMotion =
  'origin-left transition-[left,width,scale] duration-(--lurt-duration-slow) ease-(--lurt-ease-emphasized) starting:scale-x-0';
const markMotion = 'transition-[left,opacity] duration-(--lurt-duration-slow) starting:opacity-0';

type Axis = { range: TimelineRange; ticks: { day: number; label: string }[]; today: number };

/**
 * A time axis with a bar per project, from its start date to its target date, and a mark per milestone with a date
 * (#709). The drawing is for the eye; each row also says its dates and milestones in words. It reads the local copy.
 */
export function Timeline({
  workspace,
  sections,
  fit = false,
}: {
  workspace: string;
  sections: readonly TimelineSection[];
  /** Part of a page, not a page of its own: from 768 px the axis is no wider than its place, so nothing is cut off. */
  fit?: boolean;
}) {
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

  const list = useRef<HTMLDivElement>(null);
  // A project that comes or goes fades, and the rows below slide, headings included.
  useListMotion(
    list,
    sections.flatMap((section) => [
      section.key,
      ...section.projects.map(({ project }) => `${section.key}:${project.id}`),
    ]),
  );

  return (
    // Keyboard users scroll it too: a region that scrolls takes focus (accessibility.md).
    <section
      aria-label="Timeline"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
      tabIndex={0}
      className="relative overflow-x-auto rounded-lg outline-offset-2 [--names:min(11.5rem,50vw)] md:[--names:14rem]"
    >
      <div
        ref={list}
        className="relative"
        style={{ minWidth: `calc(var(--names) + ${axis.ticks.length * (fit ? FIT_TICK : TICK)}px)` }}
      >
        <div aria-hidden className="flex h-8 rounded-lg bg-surface-group-header">
          <div className={cx(names, 'rounded-l-lg bg-surface-group-header')} />
          <div className="relative flex-1">
            {axis.ticks.map((tick) => (
              <span
                key={tick.day}
                className={cx(
                  'absolute top-1/2 -translate-y-1/2 whitespace-nowrap pl-1.5 text-small-medium text-text-tertiary',
                  markMotion,
                )}
                style={{ left: `${timelinePosition(tick.day, range)}%` }}
              >
                {tick.label}
              </span>
            ))}
          </div>
        </div>
        {sections.map((section) => (
          <div key={section.key}>
            {/* Keyed for the motion even without a heading, where it takes no room. */}
            <div data-motion-key={section.key}>{section.heading}</div>
            <ul className="m-0 flex list-none flex-col p-0">
              {section.projects.map((entry) => (
                <Row
                  key={entry.project.id}
                  motionKey={`${section.key}:${entry.project.id}`}
                  workspace={workspace}
                  axis={axis}
                  {...entry}
                />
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

type RowProps = TimelineProject & { workspace: string; axis: Axis; motionKey: string };

function Row({ workspace, project, milestones, axis, motionKey }: RowProps) {
  const { range } = axis;
  const label = useProjectLabel()(project);
  const at = (day: number) => `${timelinePosition(day, range)}%`;
  const from = project.start_date ?? project.target_date;
  const to = project.target_date ?? project.start_date;
  const color = project.color ? bars[project.color] : 'bg-text-tertiary';
  const single = !project.start_date || !project.target_date;
  return (
    <li data-motion-key={motionKey} className="group/row flex min-h-14 rounded-lg motion-state hover:bg-surface-hover">
      <div
        className={cx(
          names,
          'flex flex-col justify-center rounded-l-lg bg-surface-panel py-1.5 pr-3 pl-2 motion-state group-hover/row:bg-surface-hover',
        )}
      >
        <Link
          href={routes.projectOverview(workspace, project.prefix)}
          className="flex items-center gap-2 rounded-xs text-body text-text-primary outline-offset-2 hover:underline"
        >
          <ProjectGlyph project={project} />
          <span className="truncate">{label}</span>
        </Link>
        <span className="text-small text-text-tertiary">{datesSentence(project)}</span>
        {milestones.length > 0 && (
          <span className="sr-only">
            Milestones: {milestones.map((m) => `${m.name}, ${dayLabel(m.target_date) ?? 'no date'}`).join('; ')}
          </span>
        )}
      </div>
      <div aria-hidden className="relative flex-1">
        {axis.ticks.map((tick) => (
          <span
            key={tick.day}
            className={cx('absolute inset-y-0 border-border-default border-l', markMotion)}
            style={{ left: at(tick.day) }}
          />
        ))}
        <span
          className={cx('absolute inset-y-0 border-accent-focus border-l', markMotion)}
          style={{ left: at(axis.today + 0.5) }}
        />
        {from && to && (
          <span
            data-mark={single ? 'point' : 'bar'}
            title={datesSentence(project)}
            className={cx(
              'absolute top-1/2 h-2.5 min-w-2.5 -translate-y-1/2 rounded-full',
              color,
              single && 'w-2.5',
              barMotion,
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
                className={cx(
                  'absolute top-1/2 size-3 -translate-1/2 rotate-45 rounded-[2px] border border-text-primary bg-surface-panel',
                  markMotion,
                )}
                style={{ left: at(dayNumber(milestone.target_date) + 0.5) }}
              />
            ),
        )}
      </div>
    </li>
  );
}
