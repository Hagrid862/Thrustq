'use client';

import { IconFlame } from '@tabler/icons-react';
import { type SlaTimes, slaStateOf } from '@thrustq/shared';
import { cx } from '../lib/cx';
import { useNow } from '../lib/issue/use-now';
import { slaText } from '../lib/triage/model';
import { Icon } from './icon';

const colors = {
  on_track: 'text-text-tertiary',
  at_risk: 'text-label-orange',
  breached: 'text-danger-text',
  met: 'text-text-tertiary',
  missed: 'text-danger-text',
} as const;

function Badge({ times, className }: { times: SlaTimes; className?: string }) {
  const found = slaStateOf(times, useNow());
  if (!found) return null;
  const { short, long } = slaText(found.state, found.msLeft);
  return (
    <span
      className={cx('inline-flex shrink-0 items-center gap-4 text-small tabular-nums', colors[found.state], className)}
    >
      <Icon as={IconFlame} aria-hidden />
      <span aria-hidden>{short}</span>
      <span className="sr-only">{long}</span>
    </span>
  );
}

/**
 * An issue's SLA (#708): the time left, or how long ago it was breached. Nothing, and no clock, for an issue without
 * one. `running` leaves out a finished one (met or missed), for the rows of a list.
 */
export function SlaBadge({ times, running, className }: { times: SlaTimes; running?: boolean; className?: string }) {
  if (times.sla_breaches_at === null || (running && times.sla_completed_at !== null)) return null;
  return <Badge times={times} className={className} />;
}
