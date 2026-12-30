/**
 * The words and the order of a team's triage queue and of an issue's SLA (#708, docs/product/triage.md). The SLA state
 * itself is worked out in `@thrustq/shared` (`slaStateOf`), from the same times the server holds.
 */
import type { SlaState, SyncRow } from '@thrustq/shared';

type Issue = Pick<SyncRow<'issue'>, 'id' | 'snoozed_until' | 'sla_breaches_at' | 'sla_completed_at' | 'created_at'>;

export function isSnoozed(issue: Pick<Issue, 'snoozed_until'>, now: number): boolean {
  return issue.snoozed_until !== null && Date.parse(issue.snoozed_until) > now;
}

/** The nearest SLA deadline first, issues without one after them; then the longest waiting. */
export function compareTriage(a: Issue, b: Issue): number {
  const deadline = (issue: Issue) =>
    issue.sla_breaches_at === null ? Number.POSITIVE_INFINITY : Date.parse(issue.sla_breaches_at);
  const by = deadline(a) - deadline(b);
  return (Number.isNaN(by) ? 0 : by) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
}

const MINUTE = 60_000;

/** "45m", "7h", "3d": the largest whole unit, never "0m". */
export function durationText(ms: number): string {
  const minutes = Math.max(1, Math.floor(Math.abs(ms) / MINUTE));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (24 * 60))}d`;
}

/** What the badge says and what a screen reader hears. */
export function slaText(state: SlaState, msLeft: number): { short: string; long: string } {
  const time = durationText(msLeft);
  switch (state) {
    case 'on_track':
      return { short: time, long: `SLA: ${time} left` };
    case 'at_risk':
      return { short: time, long: `SLA at risk: ${time} left` };
    case 'breached':
      return { short: `+${time}`, long: `SLA breached ${time} ago` };
    case 'met':
      return { short: 'Met', long: 'SLA met' };
    case 'missed':
      return { short: 'Missed', long: `SLA missed by ${time}` };
  }
}
