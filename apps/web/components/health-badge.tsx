import type { ProjectHealth } from '@thrustq/shared';
import { cx } from '../lib/cx';
import { healthNames } from '../lib/project/health';

const dots: Record<ProjectHealth, string> = {
  on_track: 'bg-label-green',
  at_risk: 'bg-label-orange',
  off_track: 'bg-label-red',
};

/** A project's health: a chip with a dot and its name, so the color is never the only signal. */
export function HealthBadge({ health, className }: { health: ProjectHealth; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex h-20 shrink-0 items-center gap-6 rounded-full border border-transparent bg-surface-chip px-8 text-small text-text-secondary',
        className,
      )}
    >
      <span aria-hidden className={cx('size-8 shrink-0 rounded-full', dots[health])} />
      {healthNames[health]}
    </span>
  );
}
