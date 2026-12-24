// The triage queue of a team and the clock of its SLA rules (docs/product/triage.md, #708). The SLA times themselves
// are the database's: the `issue_triage_sla` trigger writes them for every writer of an issue.
import type { IssueStatus } from '@thrustq/shared';
import { sql } from 'drizzle-orm';
import type { MutationContext } from '../mutation.js';

/**
 * Tells the trigger when the person made this change, for this transaction: a change that waited offline counts from
 * when it was made, as the client showed it. A request made through the API waited nowhere. Select it beside a row
 * lock, so it costs no statement of its own.
 */
export const slaClock = ({ now, madeAt, direct }: MutationContext) =>
  sql<string>`set_config('thrustq.sla_at', ${(direct ? now : (madeAt ?? now)).toISOString()}, true)`;

/**
 * The status of an issue created without naming one. `triage` where the team that owns the project has its queue on
 * (`triageEnabled`) and nobody in the team made it: it came from an integration, or its creator is not a member (a
 * workspace owner need not be one). The issues of a schedule are the team's own.
 */
export async function createdStatus(
  { tx, actor, permissions, origin }: MutationContext,
  teamId: string,
  triageEnabled: boolean,
): Promise<IssueStatus> {
  if (origin === 'schedule' || !triageEnabled) return 'backlog';
  if (origin === 'integration') return 'triage';
  return (await permissions.isTeamMember(tx, actor.userId, teamId)) ? 'backlog' : 'triage';
}
