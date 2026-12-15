import { defaultNotificationPreference, type NotificationType } from '@thrustq/shared';
import { type SQL, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { comment, issue, issueSubscription, notification, notificationPreference } from '../../database/schema.js';
import { projectVisibleTo } from '../../permission/visibility.js';
import { changes } from '../change-writer.js';
import type { MutationContext } from '../mutation.js';

// The notification helper (#434; P7 to P11; data-model.md "notification"): the one place that makes notifications.
// Every mutation that notifies calls it, in its own transaction, so the notification is committed with the change that
// caused it or not at all, for a push of the web app and for the issue API alike (the API runs the same handlers).
//
// Who is subscribed to an issue is computed here, not stored: `issue_subscription` holds manual choices only. The
// automatic rules (P7) are the issue's creator, its current assignee and everyone who has a comment on it; a manual
// subscribe adds a person, and a manual unsubscribe takes one out even when an automatic rule names them.
//
// A notification is made for a person only when all of these hold, in the one statement below:
// - they are not the person who made the change (P7: your own changes never notify you);
// - they can see the issue now, through its current project (P8; the visibility view leaves out people who left
//   the workspace);
// - their in-app switch for the type is on (P11; no row means the default, on).
//
// What it does not do: notify from a job (the rollover of a cycle, #425, and the cleanup write no notification), from
// the unassigning that comes with losing access (D9), or for a mention (#437).

/** What the helper needs to know about the change, besides who made it and the transaction. */
export interface NotifySpec {
  readonly issueId: string;
  /** The project the issue is in now: the person has to see it. */
  readonly projectId: string;
  readonly type: Exclude<NotificationType, 'mentioned'>;
  /** The comment, for `commented`. */
  readonly commentId?: string;
  /** Small, per type: `{ from, to }` for `status_changed`. */
  readonly data?: Record<string, unknown>;
  /**
   * Who may get it. `subscribers` (default): the people subscribed to the issue. A user id: that person only, whether
   * or not they are subscribed (for `assigned`: P7 notifies the new assignee, and a person who unsubscribed from an
   * issue by hand still wants to know it was given to them).
   */
  readonly to?: 'subscribers' | { readonly userId: string };
}

/** The people who may be notified: one set of user ids, as a derived table `c(user_id)`. */
function candidates(spec: NotifySpec): SQL {
  if (spec.to !== undefined && spec.to !== 'subscribers') return sql`select ${spec.to.userId}::uuid as user_id`;
  const id = sql`${spec.issueId}::uuid`;
  return sql`
    select ${issue.creatorId} as user_id from ${issue} where ${issue.id} = ${id}
    union
    select ${issue.assigneeId} from ${issue} where ${issue.id} = ${id} and ${issue.assigneeId} is not null
    union
    select ${comment.authorId} from ${comment} where ${comment.issueId} = ${id}
    union
    select ${issueSubscription.userId} from ${issueSubscription}
      where ${issueSubscription.issueId} = ${id} and ${issueSubscription.subscribed}`;
}

/**
 * Makes the notifications of one change, in one statement, and returns the ids of the rows it wrote (none when nobody
 * is to be told). The caller records them with `recordNotifications`, after its own writes and with its other
 * `changes.*` calls, so the change writer's counter is still the last lock the transaction takes.
 *
 * Call it after the handler's own checks and its no-op return, never for a change that wrote nothing.
 */
export async function createNotifications(
  { tx, actor }: Pick<MutationContext, 'tx' | 'actor'>,
  spec: NotifySpec,
): Promise<string[]> {
  const issueId = sql`${spec.issueId}::uuid`;
  const workspaceId = sql`${actor.workspaceId}::uuid`;
  const type = sql`${spec.type}::text`;
  // A manual unsubscribe takes a person out of the subscribers. It doesn't stop a notification meant for them alone.
  const unsubscribed =
    spec.to !== undefined && spec.to !== 'subscribers'
      ? sql``
      : sql`and not exists (
        select 1 from ${issueSubscription} as s
        where s.user_id = c.user_id and s.issue_id = ${issueId} and not s.subscribed)`;
  const defaultInApp = defaultNotificationPreference(spec.type).in_app;
  const result = await tx.execute<{ id: string }>(sql`
    insert into ${notification} (workspace_id, user_id, issue_id, type, actor_id, comment_id, data)
    select ${workspaceId}, c.user_id, ${issueId}, ${type}, ${actor.userId}::uuid,
      ${spec.commentId ?? null}::uuid, ${JSON.stringify(spec.data ?? {})}::jsonb
    from (${candidates(spec)}) as c
    where c.user_id <> ${actor.userId}::uuid
      and ${projectVisibleTo(sql`c.user_id`, sql`${spec.projectId}::uuid`)}
      ${unsubscribed}
      and coalesce((
        select p.in_app from ${notificationPreference} as p
        where p.user_id = c.user_id and p.workspace_id = ${workspaceId} and p.type = ${type}), ${defaultInApp})
    order by c.user_id
    returning id`);
  return result.rows.map((row) => row.id);
}

/** Records the `upsert` of the notifications `createNotifications` made: each reaches its owner's devices only. */
export async function recordNotifications(tx: Transaction, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await changes.upsert(tx, 'notification', ids);
}
