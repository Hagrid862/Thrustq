'use client';

import { cycleLabel, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { cx } from '../lib/cx';
import { cycleRange, cycleStage, todayOf } from '../lib/cycle/cycles';
import { useNow } from '../lib/issue/use-now';
import { projectProgressLabel, projectProgressText } from '../lib/project/progress';
import { routes } from '../lib/routes';
import { useCycleProgress } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';

/** Done out of total of the cycle's issues that the person can see (P2). */
export function useViewerCycleProgress(cycleId: string) {
  const viewerId = useSyncIdentity()?.userId;
  return useCycleProgress(cycleId, viewerId);
}

/**
 * A cycle's progress as the cycle pages write it: done out of total, the project's rule (F20, #205), counting only the
 * issues the person can see (P2). "3/7" for the eye, the sentence for a screen reader. Nothing shows for a cycle with
 * no issue to do, as for a project.
 */
export function CycleProgress({ cycleId, className }: { cycleId: string; className?: string }) {
  const progress = useViewerCycleProgress(cycleId);
  if (progress.total === 0) return null;
  return (
    <>
      <span aria-hidden className={className ?? 'ml-8 shrink-0 text-small text-text-tertiary tabular-nums'}>
        {projectProgressText(progress)}
      </span>
      <span className="sr-only">, {projectProgressLabel(progress)}</span>
    </>
  );
}

type Props = {
  workspace: string;
  team: Pick<SyncRow<'team'>, 'id' | 'name'> | undefined;
  cycle: Pick<SyncRow<'cycle'>, 'id' | 'number' | 'name' | 'starts_on' | 'ends_on'>;
};

/**
 * "Team / Cycles / Cycle 5" with the cycle's dates ("Dec 14 – Dec 27", "Current" while it runs) and its progress after
 * it (#427, layout.md, header contents). It is the page's `h1`: the team links to its list, "Cycles" to the cycles
 * page, the cycle is the page itself. One flex row, like a project's breadcrumb, so on a narrow header the names shorten
 * and the dates and the progress keep their place; the dates leave below `md`, where the header is 48 px of buttons.
 */
export function CycleBreadcrumb({ workspace, team, cycle }: Props) {
  const today = todayOf(useNow());
  const current = cycleStage(cycle, today) === 'current';
  const link =
    'min-w-0 truncate rounded-4 text-text-tertiary outline-offset-2 hover:text-text-secondary max-md:-mx-6 max-md:-my-12 max-md:px-6 max-md:py-12';
  const divider = 'shrink-0 px-6 text-text-tertiary';
  return (
    <span className="flex min-w-0 items-baseline">
      {team && (
        // On a phone the cycle's own name comes first: "Cycles" leaves below `md` and the team below 400 px (both are
        // links of the drawer too), and in between the team is what shortens.
        <>
          <Link href={routes.team(workspace, team.id)} className={cx(link, 'max-[25rem]:hidden max-md:shrink-999')}>
            {team.name}
          </Link>
          <span aria-hidden className={cx(divider, 'max-[25rem]:hidden')}>
            /
          </span>
          <Link href={routes.cycles(workspace, team.id)} className={cx(link, 'max-md:hidden')}>
            Cycles
          </Link>
          <span aria-hidden className={cx(divider, 'max-md:hidden')}>
            /
          </span>
        </>
      )}
      <span className="min-w-0 truncate">{cycleLabel(cycle)}</span>
      <span className="sr-only">, </span>
      <span className="ml-8 shrink-0 text-small text-text-tertiary max-md:hidden">{cycleRange(cycle, today)}</span>
      <span className="sr-only md:hidden">{cycleRange(cycle, today)}</span>
      {current && (
        <>
          <span aria-hidden className="ml-8 shrink-0 text-small text-accent-text max-md:hidden">
            Current
          </span>
          <span className="sr-only">, Current</span>
        </>
      )}
      <CycleProgress
        cycleId={cycle.id}
        className="ml-8 shrink-0 text-small text-text-tertiary tabular-nums max-[22.5rem]:hidden"
      />
    </span>
  );
}
