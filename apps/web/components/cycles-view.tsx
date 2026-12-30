'use client';

import { IconRefresh } from '@tabler/icons-react';
import { cycleLabel, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { useId, useRef } from 'react';
import { cx } from '../lib/cx';
import { type CycleGroups, cycleRange, groupCycles, todayOf } from '../lib/cycle/cycles';
import { capacityUsed, type Velocity } from '../lib/cycle/history';
import { useNow } from '../lib/issue/use-now';
import { useListMotion } from '../lib/list/use-list-motion';
import { teamViewState } from '../lib/list/view-state';
import { pointsLabel, projectProgressLabel, projectProgressText } from '../lib/project/progress';
import { routes } from '../lib/routes';
import { useCyclePoints, useCyclesOf, useStoreStatus, useTeamOfPerson, useTeamVelocity } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { Appear } from './appear';
import { useViewerCycleProgress } from './cycle-header';
import { EmptyState } from './empty-state';
import { Icon } from './icon';
import { ListHeading, listRow, stateArrival } from './list-heading';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { SkeletonList } from './skeleton-list';

const SECTIONS: readonly { key: keyof CycleGroups; title: string }[] = [
  { key: 'current', title: 'Current' },
  { key: 'upcoming', title: 'Upcoming' },
  { key: 'past', title: 'Past' },
];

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
}: {
  workspace: string;
  cycle: SyncRow<'cycle'>;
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
      className={cx(listRow, 'h-row text-body -outline-offset-2 max-md:h-11')}
    >
      <span className="flex w-4 shrink-0 justify-center text-text-tertiary">
        {current && <Icon as={IconRefresh} aria-hidden />}
      </span>
      <span className="sr-only">{name}</span>
      <span aria-hidden className="min-w-0 truncate text-text-primary">
        {label}
      </span>
      {number !== null && (
        <span aria-hidden className="shrink-0 text-small text-text-tertiary max-md:hidden">
          {number}
        </span>
      )}
      <span aria-hidden className="ml-auto shrink-0 text-small text-text-tertiary tabular-nums">
        {range}
      </span>
      {capacity !== null && (
        <span aria-hidden className="shrink-0 text-small text-text-tertiary tabular-nums max-md:hidden">
          {capacity}
        </span>
      )}
      {counted && (
        // The narrowest phones leave the room to the name.
        <span
          aria-hidden
          className="w-10 shrink-0 text-right text-small text-text-tertiary tabular-nums max-[22.5rem]:hidden"
        >
          {projectProgressText(progress)}
        </span>
      )}
      {points && (
        <span aria-hidden className="w-16 shrink-0 text-right text-small text-text-tertiary tabular-nums max-md:hidden">
          {over ? points.done : projectProgressText(points)} pts
        </span>
      )}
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
  const list = useRef<HTMLDivElement>(null);
  // A cycle that moves to another section, as when it starts or ends, slides there, and so do the headings.
  useListMotion(
    list,
    SECTIONS.flatMap(({ key }) => (groups[key].length === 0 ? [] : [key, ...groups[key].map((cycle) => cycle.id)])),
  );
  return (
    <div className={cx('flex flex-col', stateArrival)}>
      <Appear>
        {velocity && (
          <div className="motion-fold">
            <p className="m-0 px-4 pt-2 pb-3 text-small text-text-secondary">{velocityText(velocity)}</p>
          </div>
        )}
      </Appear>
      <div ref={list} className="relative flex flex-col gap-1">
        {SECTIONS.map(({ key, title }) =>
          groups[key].length === 0 ? null : (
            <section key={key} aria-labelledby={`${headings}-${key}`} className="flex flex-col gap-0.5">
              <div data-motion-key={key}>
                <ListHeading heading id={`${headings}-${key}`} title={title} count={groups[key].length} />
              </div>
              <ul className="m-0 flex list-none flex-col p-0">
                {groups[key].map((cycle) => (
                  <li key={cycle.id} data-motion-key={cycle.id}>
                    <CycleRow
                      workspace={workspace}
                      cycle={cycle}
                      today={today}
                      current={key === 'current'}
                      velocity={key === 'past' ? undefined : velocity}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ),
        )}
      </div>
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
                className="min-w-0 truncate rounded-xs text-text-tertiary outline-offset-2 hover:text-text-secondary max-md:-mx-1.5 max-md:-my-3 max-md:px-1.5 max-md:py-3"
              >
                {team.name}
              </Link>
              <span aria-hidden className="shrink-0 px-1.5 text-text-tertiary">
                /
              </span>
              <span className="min-w-0 truncate">Cycles</span>
            </span>
          ) : (
            'Cycles'
          )
        }
      />
      <ShellContent width="page">
        {kind === 'list' ? (
          <CycleSections workspace={workspace} groups={groupCycles(cycles, today)} today={today} velocity={velocity} />
        ) : kind === 'empty' ? (
          <EmptyState kind="cycles" className={stateArrival} />
        ) : kind === 'offline' ? (
          <EmptyState kind="offline" className={stateArrival} />
        ) : kind === 'error' ? (
          <EmptyState kind="load-error" className={stateArrival} onReload={() => window.location.reload()} />
        ) : (
          <SkeletonList />
        )}
      </ShellContent>
    </>
  );
}
