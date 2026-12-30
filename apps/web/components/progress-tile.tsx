import { ProgressBar } from '@lurtia/lurt';
import type { ProjectHealth } from '@thrustq/shared';
import type { ReactNode } from 'react';
import { HealthBadge } from './health-badge';

/** A figure of the tile: what it counts, how many, and a few words more about it. */
export type ProgressFact = { label: string; value: ReactNode; note?: string };

type Props = {
  health: ProjectHealth | null | undefined;
  progress: { done: number; total: number };
  /** Up to three, side by side and equally high. */
  facts: readonly ProgressFact[];
};

/**
 * How a project or an initiative is going, the first thing on its page: how much is done, its health, and under the bar
 * the figures that say how much is left and until when.
 */
export function ProgressTile({ health, progress, facts }: Props) {
  const { done, total } = progress;
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <section
      aria-label="Progress"
      className="flex flex-col gap-3 rounded-lg bg-surface-group-header p-2 forced-colors:border"
    >
      <div className="flex flex-col gap-2 px-2 pt-2">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="font-semibold text-[1.75rem] text-text-primary tabular-nums leading-8">{percent}%</span>
          <span className="text-body text-text-secondary tabular-nums">
            {total === 0 ? 'No issues' : `${done} of ${total} issues done`}
          </span>
          <span className="ml-auto flex h-6 items-center self-center rounded-control bg-surface-panel px-2.5 forced-colors:border">
            {health ? (
              <HealthBadge health={health} />
            ) : (
              <span className="text-small text-text-tertiary">No updates</span>
            )}
          </span>
        </div>
        <ProgressBar aria-label="Issues done" value={percent} className="bg-surface-pressed" />
      </div>
      {facts.length > 0 && (
        <dl className="m-0 grid auto-cols-fr grid-flow-col gap-2">
          {facts.map((fact) => (
            <div
              key={fact.label}
              className="flex min-w-0 flex-col gap-0.5 rounded-md bg-surface-panel px-3 py-2 forced-colors:border"
            >
              <dt className="text-small text-text-tertiary">{fact.label}</dt>
              <dd className="m-0 text-body-medium text-text-primary tabular-nums">{fact.value}</dd>
              {fact.note && <dd className="m-0 text-small text-text-tertiary">{fact.note}</dd>}
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
