'use client';

import { IconRefresh } from '@tabler/icons-react';
import { cycleLabel, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { useId } from 'react';
import { type CycleGroups, cycleRange, groupCycles, todayOf } from '../lib/cycle/cycles';
import { useNow } from '../lib/issue/use-now';
import { teamViewState } from '../lib/list/view-state';
import { projectProgressLabel, projectProgressText } from '../lib/project/progress';
import { routes } from '../lib/routes';
import { useCyclesOf, useStoreStatus, useTeamOfPerson } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useViewerCycleProgress } from './cycle-header';
import { EmptyState } from './empty-state';
import { Icon } from './icon';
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
 * space before each comma (#506).
 */
function CycleRow({
  workspace,
  cycle,
  today,
  current,
}: {
  workspace: string;
  cycle: SyncRow<'cycle'>;
  today: string;
  current: boolean;
}) {
  const label = cycleLabel(cycle);
  const number = cycle.name === null ? null : `Cycle ${cycle.number}`;
  const range = cycleRange(cycle, today);
  const progress = useViewerCycleProgress(cycle.id);
  const counted = progress.total > 0;
  const name = [label, number, range, counted ? projectProgressLabel(progress) : null]
    .filter((part) => part !== null)
    .join(', ');
  return (
    <Link
      href={routes.cycle(workspace, cycle.team_id, cycle.number)}
      className="flex h-row max-md:h-44 items-center gap-12 rounded-6 pr-12 pl-16 text-body -outline-offset-2 transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-hover hover:duration-(--motion-hover-in)"
    >
      <span className="flex w-16 shrink-0 justify-center text-text-tertiary">
        {current && <Icon as={IconRefresh} aria-hidden />}
      </span>
      <span className="sr-only">{name}</span>
      <span aria-hidden className="min-w-0 truncate text-text-primary">
        {label}
      </span>
      {number !== null && (
        <span aria-hidden className="shrink-0 text-small text-text-tertiary">
          {number}
        </span>
      )}
      <span aria-hidden className="ml-auto shrink-0 text-small text-text-tertiary tabular-nums">
        {range}
      </span>
      {counted && (
        <span aria-hidden className="w-40 shrink-0 text-right text-small text-text-tertiary tabular-nums">
          {projectProgressText(progress)}
        </span>
      )}
    </Link>
  );
}

function CycleSections({ workspace, groups, today }: { workspace: string; groups: CycleGroups; today: string }) {
  const headings = useId();
  return (
    <div className="flex flex-col gap-16 py-8">
      {SECTIONS.map(({ key, title }) =>
        groups[key].length === 0 ? null : (
          <section key={key} aria-labelledby={`${headings}-${key}`} className="flex flex-col gap-2">
            <h2 className="flex h-32 items-center gap-8 rounded-6 bg-surface-group-header pl-16 text-body-medium text-text-primary">
              <span id={`${headings}-${key}`}>{title}</span>
              <span className="text-small text-text-tertiary tabular-nums">{groups[key].length}</span>
            </h2>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {groups[key].map((cycle) => (
                <li key={cycle.id}>
                  <CycleRow workspace={workspace} cycle={cycle} today={today} current={key === 'current'} />
                </li>
              ))}
            </ul>
          </section>
        ),
      )}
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
                className="min-w-0 truncate rounded-4 text-text-tertiary outline-offset-2 hover:text-text-secondary max-md:-mx-6 max-md:-my-12 max-md:px-6 max-md:py-12"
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
          <CycleSections workspace={workspace} groups={groupCycles(cycles, today)} today={today} />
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
