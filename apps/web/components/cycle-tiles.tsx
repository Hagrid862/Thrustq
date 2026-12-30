import { ProgressBar } from '@lurtia/lurt';
import { cycleLabel, daysBetween, type SyncRow } from '@thrustq/shared';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { cycleRange } from '../lib/cycle/cycles';
import { capacityUsed, VELOCITY_CYCLES, type Velocity } from '../lib/cycle/history';
import { useQuery } from '../lib/store';
import { selectCompletedCycles } from '../lib/store/query';
import { useSyncIdentity } from '../lib/sync/provider';
import { useViewerCycleProgress } from './cycle-header';

/** How many finished cycles the chart shows: enough to see a trend, few enough for a phone. */
const CHARTED = 8;

function Tile({
  label,
  title,
  note,
  children,
}: {
  label: string;
  title: ReactNode;
  note: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="flex min-w-0 flex-col gap-2 rounded-lg bg-surface-group-header p-2 forced-colors:border"
    >
      <div className="flex min-w-0 items-baseline justify-between gap-3 px-2 pt-1">
        <span className="min-w-0 truncate text-body-medium font-semibold text-text-primary">{title}</span>
        <span className="shrink-0 text-small text-text-tertiary tabular-nums">{note}</span>
      </div>
      <div className="flex min-w-0 grow flex-col justify-between gap-3 rounded-md bg-surface-panel px-4 py-3 forced-colors:border">
        {children}
      </div>
    </section>
  );
}

function daysLeft(cycle: SyncRow<'cycle'>, today: string): string {
  const days = daysBetween(today, cycle.ends_on);
  return days === 0 ? 'Ends today' : `${days} ${days === 1 ? 'day' : 'days'} left`;
}

/** How far the running cycle is, how much of the team's capacity it takes, and how long it has. */
function CurrentTile({
  cycle,
  today,
  velocity,
}: {
  cycle: SyncRow<'cycle'>;
  today: string;
  velocity: Velocity | null;
}) {
  const { done, total } = useViewerCycleProgress(cycle.id);
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  const used = total === 0 ? null : capacityUsed(total, velocity);
  return (
    <Tile label="Current cycle" title={cycleLabel(cycle)} note={cycleRange(cycle, today)}>
      <p className="m-0 flex flex-wrap items-baseline gap-x-2 tabular-nums">
        <span className="font-semibold text-[1.75rem] text-text-primary leading-8">{percent}%</span>
        <span className="text-body text-text-secondary">{total === 0 ? 'No issues' : `${done} of ${total} done`}</span>
      </p>
      <div className="flex flex-col gap-2">
        <ProgressBar aria-label="Issues done in the current cycle" value={percent} className="bg-surface-pressed" />
        <p className="m-0 flex justify-between gap-3 text-small text-text-tertiary tabular-nums">
          <span>{daysLeft(cycle, today)}</span>
          {used !== null && <span>Takes {used}% of capacity</span>}
        </p>
      </div>
    </Tile>
  );
}

/** What the last finished cycles completed, a bar for each; the ones the velocity is taken from are filled. */
function VelocityTile({ teamId, today, velocity }: { teamId: string; today: string; velocity: Velocity }) {
  const viewerId = useSyncIdentity()?.userId;
  const cycles = useQuery(`completed-cycles:${teamId}:${viewerId}:${today}`, (query) =>
    selectCompletedCycles(query, teamId, viewerId, today, CHARTED),
  );
  const most = Math.max(1, ...cycles.map(({ completed }) => completed));
  const from = velocity.cycles === 1 ? 'the last cycle' : `the last ${velocity.cycles} cycles`;
  return (
    <Tile label="Velocity" title="Velocity" note={`From ${from}`}>
      <div className="flex min-w-0 grow items-end justify-between gap-4 max-[22.5rem]:flex-col max-[22.5rem]:items-stretch">
        <p className="m-0 flex flex-col self-start whitespace-nowrap">
          <span className="font-semibold text-[1.75rem] text-text-primary tabular-nums leading-8">
            {velocity.issues}
          </span>
          <span className="text-body text-text-secondary">{velocity.issues === 1 ? 'issue' : 'issues'} per cycle</span>
        </p>
        <ul
          aria-label="Issues completed in each cycle"
          className="m-0 flex list-none items-end gap-1.5 p-0 max-md:gap-1"
        >
          {cycles.map(({ cycle, completed }, index) => (
            <li
              key={cycle.id}
              title={`${cycleLabel(cycle)}: ${completed} completed`}
              className="flex w-6 flex-col max-md:w-5 items-center gap-1 text-small text-text-tertiary tabular-nums"
            >
              <span className="sr-only">
                {cycleLabel(cycle)}: {completed} completed
              </span>
              <span aria-hidden className="leading-4">
                {completed}
              </span>
              <span
                aria-hidden
                // 48 px for the most, and a line for none.
                style={{ height: Math.max(2, Math.round((completed / most) * 48)) }}
                className={cx(
                  'w-full rounded-xs transition-[height] duration-(--lurt-duration-base) starting:h-0! forced-colors:border',
                  index >= cycles.length - VELOCITY_CYCLES ? 'bg-accent-text' : 'bg-surface-pressed',
                )}
              />
            </li>
          ))}
        </ul>
      </div>
    </Tile>
  );
}

type Props = {
  teamId: string;
  current: SyncRow<'cycle'> | undefined;
  today: string;
  /** `null` before a first cycle has finished. */
  velocity: Velocity | null;
};

/** The top of a team's cycles: the running one and the velocity, side by side and equally high, or the one there is. */
export function CycleTiles({ teamId, current, today, velocity }: Props) {
  return (
    <div className={cx('grid gap-1.5', current && velocity && 'md:grid-cols-2')}>
      {current && <CurrentTile cycle={current} today={today} velocity={velocity} />}
      {velocity && <VelocityTile teamId={teamId} today={today} velocity={velocity} />}
    </div>
  );
}
