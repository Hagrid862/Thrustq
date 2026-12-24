// SLA rules by priority (#708, docs/product/triage.md). The database keeps the three times of an issue
// (the `issue_triage_sla` trigger) and the offline client works them out with `slaAfter`: the two say the same, which
// `sla-trigger.spec.ts` of the API checks. The state shown is worked out from the times with `slaStateOf`.
import { z } from 'zod';
import type { IssuePriority } from './issue-priority.js';
import { type IssueStatus, isClosedStatus, isDroppedStatus } from './issue-status.js';

/** A year. */
export const SLA_HOURS_MAX = 8760;

export const slaHoursSchema = z.int().min(1).max(SLA_HOURS_MAX);

/** A team's rules: the hours an issue of a priority has, `null` for none. An issue with no priority has no rule. */
export type SlaRules = {
  sla_urgent_hours: number | null;
  sla_high_hours: number | null;
  sla_medium_hours: number | null;
  sla_low_hours: number | null;
};

export function slaHoursOf(rules: SlaRules | undefined, priority: IssuePriority): number | null {
  if (!rules || priority === 'none') return null;
  return rules[`sla_${priority}_hours`];
}

/** The times of an issue's SLA. All `null` when it has none; `sla_completed_at` is when it was done. */
export type SlaTimes = {
  sla_started_at: string | null;
  sla_breaches_at: string | null;
  sla_completed_at: string | null;
};

export const NO_SLA: SlaTimes = { sla_started_at: null, sla_breaches_at: null, sla_completed_at: null };

type Ruled = { status: IssueStatus; priority: IssuePriority };

const HOUR = 3_600_000;

const after = (from: string, hours: number) => new Date(Date.parse(from) + hours * HOUR).toISOString();

/**
 * The times after a create (`before` is `null`) or a change made at `at`, with `hours` the rule of the team that owns
 * the issue now for its priority now:
 *
 * - a canceled or duplicate issue has no SLA;
 * - an open issue without one starts it when it is created, gets another priority or team, or is reopened;
 * - another priority or team, or a reopening, gives a running SLA the deadline of the rule, counted from the start it
 *   has, and takes it away where there is no rule;
 * - done keeps the deadline and says when it was done.
 */
export function slaAfter(
  before: (Ruled & SlaTimes) | null,
  next: Ruled,
  hours: number | null,
  at: string,
  teamChanged = false,
): SlaTimes {
  if (isDroppedStatus(next.status)) return NO_SLA;
  const closed = isClosedStatus(next.status);
  let started = before?.sla_started_at ?? null;
  let breaches = before?.sla_breaches_at ?? null;
  let completed = before?.sla_completed_at ?? null;
  const changed =
    !before || teamChanged || before.priority !== next.priority || (!closed && isClosedStatus(before.status));
  if (!closed) {
    completed = null;
    if (changed && hours === null) {
      started = null;
      breaches = null;
    } else if (changed && hours !== null) {
      started ??= at;
      breaches = after(started, hours);
    }
  } else if (started !== null) {
    completed ??= at;
  }
  return { sla_started_at: started, sla_breaches_at: breaches, sla_completed_at: completed };
}

export type SlaState = 'on_track' | 'at_risk' | 'breached' | 'met' | 'missed';

/** At risk once less than a quarter of the time is left, and never longer than a day before the deadline. */
export function slaRiskFrom(times: { sla_started_at: string; sla_breaches_at: string }): number {
  const breaches = Date.parse(times.sla_breaches_at);
  return breaches - Math.min(24 * HOUR, (breaches - Date.parse(times.sla_started_at)) / 4);
}

/** The state at `now` (milliseconds) and the time left, negative once over. `null` without an SLA. */
export function slaStateOf(times: SlaTimes, now: number): { state: SlaState; msLeft: number } | null {
  const { sla_started_at: started, sla_breaches_at: breaches, sla_completed_at: completed } = times;
  if (started === null || breaches === null) return null;
  const deadline = Date.parse(breaches);
  if (completed !== null) {
    const spare = deadline - Date.parse(completed);
    return { state: spare >= 0 ? 'met' : 'missed', msLeft: spare };
  }
  const msLeft = deadline - now;
  if (msLeft <= 0) return { state: 'breached', msLeft };
  const risky = now >= slaRiskFrom({ sla_started_at: started, sla_breaches_at: breaches });
  return { state: risky ? 'at_risk' : 'on_track', msLeft };
}
