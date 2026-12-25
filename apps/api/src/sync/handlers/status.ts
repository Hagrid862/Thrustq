import { DEFAULT_TEAM_STATUS_NAMES, type IssueStatus } from '@thrustq/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { activityEvent, notification, project, teamStatus } from '../../database/schema.js';
import { type MutationContext, MutationRejection } from '../mutation.js';

// The team status of an issue mutation (docs/product/statuses.md). `issue.status` is the category; the database fills
// `issue.status_id` for a write that names only that (the `issue_status_assign` trigger).

/**
 * The status `statusId` of the team that owns the project, whose visibility the caller has checked. One the team does
 * not have (deleted, or the issue moved, while the change waited offline) reads as none, so the category applies. The
 * issue API changes nothing offline, so there it refuses.
 */
export async function chosenStatus(context: MutationContext, projectId: string, statusId: string | undefined) {
  if (statusId === undefined) return undefined;
  const [found] = await context.tx
    .select({ id: teamStatus.id, category: teamStatus.category })
    .from(teamStatus)
    .innerJoin(project, eq(project.teamId, teamStatus.teamId))
    .where(and(eq(project.id, projectId), eq(teamStatus.id, statusId)));
  if (!found && context.direct) {
    throw new MutationRejection('validation_failed', "The issue's team has no such status");
  }
  return found;
}

/** An issue's status before or after a change: the category and the team's status in it. */
type StatusSide = { status: IssueStatus; statusId: string | null };
type StatusDetails = { from_id?: string; to_id?: string; from_name?: string; to_name?: string };

/**
 * What a status change adds to its Activity and notification about the team's statuses: their ids, `from_id` and
 * `to_id` (what a webhook says, #810), and `from_name` and `to_name` only where the team's names say more than the
 * category does.
 */
export async function statusChangeDetails(tx: Transaction, from: StatusSide, to: StatusSide): Promise<StatusDetails> {
  const ids = [from.statusId, to.statusId].filter((id) => id !== null);
  if (ids.length === 0) return {};
  const rows = await tx
    .select({ id: teamStatus.id, name: teamStatus.name })
    .from(teamStatus)
    .where(inArray(teamStatus.id, ids));
  return statusDetailsOf(rows, from, to);
}

/** `statusChangeDetails` over the team statuses already read, for a change of many issues at once. */
export function statusDetailsOf(
  statuses: readonly { id: string; name: string }[],
  from: StatusSide,
  to: StatusSide,
): StatusDetails {
  const nameOf = (id: string | null) => statuses.find((row) => row.id === id)?.name;
  const said = (side: StatusSide) => {
    const name = nameOf(side.statusId);
    if (name === undefined) return undefined;
    // Within one category only the names tell the two apart.
    return from.status === to.status || name !== DEFAULT_TEAM_STATUS_NAMES[side.status] ? name : undefined;
  };
  const details: StatusDetails = {};
  if (from.statusId !== null && nameOf(from.statusId) !== undefined) details.from_id = from.statusId;
  if (to.statusId !== null && nameOf(to.statusId) !== undefined) details.to_id = to.statusId;
  const fromName = said(from);
  const toName = said(to);
  if (fromName !== undefined) details.from_name = fromName;
  if (toName !== undefined) details.to_name = toName;
  return details;
}

/**
 * Takes the team's status names and ids out of an issue's Activity and notifications, when it leaves the team. They are team
 * data: the people of the new team need not see the old one. The entries keep their categories. The move records the
 * rows again (`changes.issueMoved`), so every copy gets them without the names.
 */
export async function forgetStatusNames(tx: Transaction, issueId: string): Promise<void> {
  await tx
    .update(activityEvent)
    .set({ data: sql`${activityEvent.data} - 'from_name' - 'to_name' - 'from_id' - 'to_id'` })
    .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, 'status_changed')));
  await tx
    .update(notification)
    .set({ data: sql`${notification.data} - 'from_name' - 'to_name' - 'from_id' - 'to_id'` })
    .where(and(eq(notification.issueId, issueId), eq(notification.type, 'status_changed')));
}
