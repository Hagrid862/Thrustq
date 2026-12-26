'use client';

import { cycleLabel, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { useId } from 'react';
import { cx } from '../lib/cx';
import { type CycleGroups, cycleRange, groupCycles, todayOf } from '../lib/cycle/cycles';
import { capacityUsed, type Velocity } from '../lib/cycle/history';
import { useNow } from '../lib/issue/use-now';
import { teamViewState } from '../lib/list/view-state';
import { pointsLabel, projectProgressLabel, projectProgressText } from '../lib/project/progress';
import { routes } from '../lib/routes';
import {
  selectCyclePoints,
  selectCycleProgress,
  useCyclePoints,
  useCyclesOf,
  useQuery,
  useStoreStatus,
  useTeamOfPerson,
  useTeamVelocity,
} from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { summaryBar, useViewerCycleProgress } from './cycle-header';
import { EmptyState } from './empty-state';
import { listHeadClass } from './list-head';
import { ProgressBar } from './progress-bar';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { SkeletonList } from './skeleton-list';

const SECTIONS: readonly { key: keyof CycleGroups; title: string }[] = [
  { key: 'current', title: 'Current' },
  { key: 'upcoming', title: 'Upcoming' },
  { key: 'past', title: 'Past' },
];

/** The columns some cycle fills. One no row fills is left out. */
type Shown = { capacity: boolean; points: boolean };

/**
 * The columns from `md`: cycle, dates, progress and, when a cycle fills them, capacity and points. The name keeps to a
 * set width, so the dates stay beside it, and the progress takes the room that is left. A group's heading and its rows
 * share them; a phone row is the name and the dates, then the rest on a second line.
 */
const columnsOf = ({ capacity, points }: Shown) =>
  cx(
    'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-12',
    capacity && points
      ? 'md:grid-cols-[minmax(0,240px)_160px_minmax(0,1fr)_128px_80px]'
      : capacity
        ? 'md:grid-cols-[minmax(0,240px)_160px_minmax(0,1fr)_128px]'
        : points
          ? 'md:grid-cols-[minmax(0,240px)_160px_minmax(0,1fr)_80px]'
          : 'md:grid-cols-[minmax(0,240px)_160px_minmax(0,1fr)]',
  );

/** The running cycle stands out as a card, like a card of the board; the others are rows. */
const currentCard = 'rounded-12 bg-surface-raised py-16 shadow-control hover:bg-surface-chip-hover hover:shadow-raised';
const plainRow = 'min-h-row rounded-8 py-4 hover:bg-surface-hover max-md:min-h-56 max-md:py-8';

/**
 * One cycle of the list: a link to its page with the name, the dates and the progress, done out of total, of the issues
 * the person can see (#427). What is drawn is hidden from a screen reader, which reads the name as one string: the same
 * words in the same order (WCAG 2.5.3), the progress as a sentence. Built from the drawn spans, the name would get a
 * space before each comma (#506). A cycle that is not over also says how much of the team's capacity its scope takes
 * (#705), once a cycle has finished.
 */
function CycleRow({
  workspace,
  cycle,
  today,
  current,
  velocity,
  shown,
}: {
  workspace: string;
  cycle: SyncRow<'cycle'>;
  /** The columns of the table. */
  shown: Shown;
  today: string;
  current: boolean;
  /** Left out for a cycle that is over. */
  velocity?: Velocity | null;
}) {
  const label = cycleLabel(cycle);
  const number = cycle.name === null ? null : `Cycle ${cycle.number}`;
  const range = cycleRange(cycle, today);
  const progress = useViewerCycleProgress(cycle.id);
  const points = useCyclePoints(cycle.id, useSyncIdentity()?.userId);
  // The unfinished issues of a cycle that is over have moved on: only what it completed still adds up.
  const over = velocity === undefined;
  const pointsRead =
    points && (over ? `${points.done} point${points.done === 1 ? '' : 's'} done` : pointsLabel(points));
  const counted = progress.total > 0;
  const used = counted ? capacityUsed(progress.total, velocity ?? null) : null;
  const capacity = used === null ? null : `${used}% of capacity`;
  const name = [label, number, range, counted ? projectProgressLabel(progress) : null, pointsRead, capacity]
    .filter((part) => part !== null)
    .join(', ');
  return (
    <Link
      href={routes.cycle(workspace, cycle.team_id, cycle.number)}
      className={cx(
        columnsOf(shown),
        // A phone's name and dates, of two sizes, stand on one line.
        'max-md:items-baseline',
        'gap-y-4 border border-transparent px-16 text-body -outline-offset-2 transition-[color,background-color,box-shadow] duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)',
        current ? currentCard : plainRow,
      )}
    >
      <span className="sr-only">{name}</span>
      <span className="flex min-w-0 items-baseline gap-8">
        <span aria-hidden className={cx('min-w-0 truncate text-text-primary', current && 'text-body-medium')}>
          {label}
        </span>
        {number !== null && (
          <span aria-hidden className="shrink-0 text-small text-text-tertiary">
            {number}
          </span>
        )}
      </span>
      <span aria-hidden className="text-small text-text-secondary tabular-nums max-md:text-text-tertiary">
        {range}
      </span>
      <span className="col-span-2 flex flex-wrap items-center gap-x-12 gap-y-4 md:contents">
        <span className="flex min-w-0 items-center gap-8">
          <ProgressBar
            done={progress.done}
            total={progress.total}
            className="w-64 md:w-full md:min-w-0 md:max-w-400 md:shrink"
          />
          <span aria-hidden className="shrink-0 text-small text-text-secondary tabular-nums">
            {counted ? `${progress.done} of ${progress.total} done` : 'No issues'}
          </span>
        </span>
        {shown.capacity && (
          <span aria-hidden className={cx('text-small text-text-tertiary tabular-nums', !capacity && 'max-md:hidden')}>
            {/* A cycle that is over takes no capacity: its cell stays clear. */}
            {capacity ?? (over ? null : '–')}
          </span>
        )}
        {shown.points && (
          <span
            aria-hidden
            className={cx('text-small text-text-tertiary tabular-nums md:text-right', !points && 'max-md:hidden')}
          >
            {points ? `${over ? points.done : projectProgressText(points)} pts` : '–'}
          </span>
        )}
      </span>
    </Link>
  );
}

/** "Velocity: 4 issues per cycle, from the last 3 cycles". */
function velocityText({ issues, cycles }: Velocity): string {
  const from = cycles === 1 ? 'the last cycle' : `the last ${cycles} cycles`;
  return `Velocity: ${issues} ${issues === 1 ? 'issue' : 'issues'} per cycle, from ${from}`;
}

type SectionsProps = {
  workspace: string;
  groups: CycleGroups;
  today: string;
  velocity: Velocity | null;
};

function CycleSections({ workspace, groups, today, velocity }: SectionsProps) {
  const headings = useId();
  const userId = useSyncIdentity()?.userId;
  const ids = SECTIONS.flatMap(({ key }) => groups[key].map((cycle) => cycle.id));
  // A column of dashes says nothing. Points are there once a cycle's issues are estimated; capacity once finished
  // cycles have completed something and a cycle that isn't over has issues.
  const points = useQuery(`cycles-points:${userId}:${ids.join()}`, (query) =>
    ids.some((id) => selectCyclePoints(query, id, userId) !== null),
  );
  const open = [...groups.current, ...groups.upcoming].map((cycle) => cycle.id);
  const scoped = useQuery(`cycles-scoped:${userId}:${open.join()}`, (query) =>
    open.some((id) => selectCycleProgress(query, id, userId).total > 0),
  );
  // No share can be taken of a velocity of nothing.
  const shown = { capacity: velocity !== null && velocity.issues > 0 && scoped, points };
  return (
    <div className="flex flex-col gap-8 p-8">
      {velocity && <VelocityLine velocity={velocity} />}
      {SECTIONS.map(({ key, title }) =>
        groups[key].length === 0 ? null : (
          <section key={key} aria-labelledby={`${headings}-${key}`} className="flex flex-col gap-2">
            <div className={cx(listHeadClass, columnsOf(shown), 'rounded-8 border border-transparent px-16')}>
              <h2 className="flex items-center gap-8 text-body-medium text-text-primary">
                <span id={`${headings}-${key}`}>{title}</span>
                <span className="text-small text-text-tertiary tabular-nums">{groups[key].length}</span>
              </h2>
              {/* Seen only: each row says these words itself. */}
              <span aria-hidden className="max-md:hidden">
                Dates
              </span>
              <span aria-hidden className="max-md:hidden">
                Progress
              </span>
              {shown.capacity && (
                <span aria-hidden className="max-md:hidden">
                  {key !== 'past' && 'Capacity'}
                </span>
              )}
              {shown.points && (
                <span aria-hidden className="text-right max-md:hidden">
                  Points
                </span>
              )}
            </div>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {groups[key].map((cycle) => (
                <li key={cycle.id}>
                  <CycleRow
                    workspace={workspace}
                    cycle={cycle}
                    today={today}
                    current={key === 'current'}
                    velocity={key === 'past' ? undefined : velocity}
                    shown={shown}
                  />
                </li>
              ))}
            </ul>
          </section>
        ),
      )}
    </div>
  );
}

/** The team's velocity on a line over the cycles; a screen reader hears it as one sentence. */
function VelocityLine({ velocity }: { velocity: Velocity }) {
  const { issues, cycles } = velocity;
  return (
    <div className={summaryBar}>
      <p className="sr-only">{velocityText(velocity)}</p>
      <span aria-hidden className="text-text-tertiary">
        Velocity
      </span>
      <span aria-hidden className="text-small-medium text-text-primary tabular-nums">
        {issues} {issues === 1 ? 'issue' : 'issues'} per cycle
      </span>
      <span aria-hidden className="text-text-tertiary">
        from {cycles === 1 ? 'the last cycle' : `the last ${cycles} cycles`}
      </span>
    </div>
  );
}

type Props = {
  /** The workspace slug of the address. */
  workspace: string;
  /** The team's id from the address, already checked to be one. */
  teamId: string;
};

/**
 * A team's cycles (P1, #427): the running one, the upcoming ones and the past ones, each with its dates and its progress.
 * Read from the local copy. A team the person isn't in is Not found, as for its list. The page lists whatever cycles the
 * team has, whether cycles are on or not: turning them off keeps the current and the past ones readable (P3).
 */
export function CyclesView({ workspace, teamId }: Props) {
  const identity = useSyncIdentity();
  const storeStatus = useStoreStatus();
  const sync = useSyncStatus();
  const team = useTeamOfPerson(teamId, identity?.userId);
  const cycles = useCyclesOf(team ? teamId : null);
  const today = todayOf(useNow());
  const velocity = useTeamVelocity(team ? teamId : null, identity?.userId, today);

  const { kind } = teamViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    teamFound: team !== undefined,
    sync,
    issueCount: cycles.length,
  });

  if (kind === 'not-found') return <ShellNotFound />;

  return (
    <>
      <ShellHeader
        title={
          team ? (
            <span className="flex min-w-0 items-baseline">
              <Link
                href={routes.team(workspace, team.id)}
                className="-mx-4 -my-2 min-w-32 shrink-9999 truncate rounded-4 px-4 py-2 text-text-tertiary -outline-offset-2 hover:text-text-secondary max-md:-mx-6 max-md:-my-12 max-md:px-6 max-md:py-12"
              >
                {team.name}
              </Link>
              <span aria-hidden className="shrink-0 px-6 text-text-tertiary">
                /
              </span>
              <span className="min-w-0 truncate">Cycles</span>
            </span>
          ) : (
            'Cycles'
          )
        }
      />
      <ShellContent>
        {kind === 'list' ? (
          <CycleSections workspace={workspace} groups={groupCycles(cycles, today)} today={today} velocity={velocity} />
        ) : kind === 'empty' ? (
          <EmptyState kind="cycles" />
        ) : kind === 'offline' ? (
          <EmptyState kind="offline" />
        ) : kind === 'error' ? (
          <EmptyState kind="load-error" onReload={() => window.location.reload()} />
        ) : (
          <SkeletonList />
        )}
      </ShellContent>
    </>
  );
}
