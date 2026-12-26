'use client';

import { cycleLabel, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { cx } from '../lib/cx';
import { cycleRange, cycleStage, todayOf } from '../lib/cycle/cycles';
import { useNow } from '../lib/issue/use-now';
import { pointsLabel, projectProgressLabel } from '../lib/project/progress';
import { routes } from '../lib/routes';
import { useCyclePoints, useCycleProgress } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { CycleDetailsButton } from './cycle-details-button';
import { ProgressBar } from './progress-bar';

/** Done out of total of the cycle's issues that the person can see (P2). */
export function useViewerCycleProgress(cycleId: string) {
  const viewerId = useSyncIdentity()?.userId;
  return useCycleProgress(cycleId, viewerId);
}

/**
 * A line of facts over a list: a cycle's summary, a team's velocity. A bar like the filter bar, with no surface of its
 * own, its words 16 px in like every row under it.
 */
export const summaryBar = 'flex min-h-40 shrink-0 flex-wrap items-center gap-x-12 gap-y-4 px-16 py-4 text-small';

type Props = {
  workspace: string;
  team: Pick<SyncRow<'team'>, 'id' | 'name' | 'cycles_enabled'> | undefined;
  cycle: Pick<SyncRow<'cycle'>, 'id' | 'number' | 'name' | 'starts_on' | 'ends_on'>;
};

const stageNames = { current: 'Current', upcoming: 'Upcoming', past: 'Past' } as const;

/**
 * The facts of a cycle over its list, on every device: whether it runs, its dates, how much of it is done, and the way
 * to its details. The progress counts only the issues the person can see (P2), the project's rule (F20, #205); nothing
 * of it shows for a cycle with no issue to do.
 */
export function CycleSummary({ cycle }: { cycle: SyncRow<'cycle'> }) {
  const today = todayOf(useNow());
  const stage = cycleStage(cycle, today);
  const progress = useViewerCycleProgress(cycle.id);
  const points = useCyclePoints(cycle.id, useSyncIdentity()?.userId);
  return (
    <section aria-label="Cycle summary" className={cx(summaryBar, 'text-text-secondary')}>
      <span className="inline-flex h-20 shrink-0 items-center rounded-full bg-surface-chip px-8 text-text-primary">
        {stageNames[stage]}
      </span>
      <span className="tabular-nums">{cycleRange(cycle, today)}</span>
      {progress.total > 0 && (
        <span className="flex items-center gap-8 tabular-nums">
          {/* A phone keeps the facts on one line: the words say what the bar would. */}
          <ProgressBar done={progress.done} total={progress.total} className="w-120 max-md:hidden" />
          {progress.done} of {progress.total} done
        </span>
      )}
      {/* The unfinished issues of a past cycle have moved on, so only what it completed still adds up. */}
      {points && (
        <span className="tabular-nums">
          {stage === 'past' ? `${points.done} point${points.done === 1 ? '' : 's'} done` : pointsLabel(points)}
        </span>
      )}
      <span className="ml-auto">
        <CycleDetailsButton cycle={cycle} />
      </span>
    </section>
  );
}

/**
 * "Team / Cycles / Cycle 5", with the cycle's dates, "Current" while it runs and its progress read after it (#427,
 * layout.md, header contents). It is the page's `h1`: the team links to its list, "Cycles" to the cycles
 * page, the cycle is the page itself. One flex row, like a project's breadcrumb, so on a narrow header the names shorten.

 */
export function CycleBreadcrumb({ workspace, team, cycle }: Props) {
  const today = todayOf(useNow());
  const current = cycleStage(cycle, today) === 'current';
  const progress = useViewerCycleProgress(cycle.id);
  const link =
    '-mx-4 -my-2 min-w-0 truncate rounded-4 px-4 py-2 text-text-tertiary -outline-offset-2 hover:text-text-secondary max-md:-mx-6 max-md:-my-12 max-md:px-6 max-md:py-12';
  const divider = 'shrink-0 px-6 text-text-tertiary';
  // With cycles turned off the sidebar has no "Cycles", so this link is the only way to the past ones and stays at
  // every width; the cycle's name goes under it when they don't fit on one line.
  const off = team?.cycles_enabled === false;
  return (
    <span className={cx('flex min-w-0 items-baseline', off && 'max-md:flex-wrap')}>
      {team && (
        // On a phone the cycle's own name comes first: "Cycles" leaves below `md` (the drawer has it) and the team below
        // 400 px, and in between the team is what shortens.
        <>
          <Link href={routes.team(workspace, team.id)} className={cx(link, 'max-[25rem]:hidden max-md:shrink-999')}>
            {team.name}
          </Link>
          <span aria-hidden className={cx(divider, 'max-[25rem]:hidden')}>
            /
          </span>
          <Link
            href={routes.cycles(workspace, team.id)}
            className={cx(link, off ? 'max-[22.5rem]:text-small' : 'max-md:hidden')}
          >
            Cycles
          </Link>
          {/* Wherever "Cycles" shows, so the two never read as one word. */}
          <span aria-hidden className={cx(divider, !off && 'max-md:hidden')}>
            /
          </span>
        </>
      )}
      {/* On a phone a long name takes the header's two lines before it is cut, in smaller type at 320 px. */}
      <span
        className={cx(
          'min-w-0 truncate max-[22.5rem]:text-small',
          !off && 'max-md:line-clamp-2 max-md:whitespace-normal max-md:wrap-anywhere',
        )}
      >
        {cycleLabel(cycle)}
      </span>
      {/* Seen in the summary over the list (`CycleSummary`); the page's title still says them. */}
      <span className="sr-only">
        , {cycleRange(cycle, today)}
        {current && ', Current'}
        {progress.total > 0 && `, ${projectProgressLabel(progress)}`}
      </span>
    </span>
  );
}
