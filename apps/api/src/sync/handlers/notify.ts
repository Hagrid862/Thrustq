import { defaultNotificationPreference, type NotificationType } from '@thrustq/shared';
import { type SQL, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import {
  comment,
  issue,
  issueSubscription,
  notification,
  notificationPreference,
  writeTime,
} from '../../database/schema.js';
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
// - their in-app switch or their email switch for the type is on (P11; no row means the defaults: in-app on for every
//   type, email on for `assigned` and `mentioned`). A row is written when either is on, and not when both are off: the
//   email digest (#445) reads `notification` rows, so a person with in-app off and email on still needs the row. Whether
//   the row shows in the Inbox is the reader's decision (the page and the badge, #436, filter by the current `in_app`).
//
// What it does not do: notify from a job (the rollover of a cycle, #425, and the cleanup write no notification) or from
// the unassigning that comes with losing access (D9). Mentions go through the same statement (`mention.ts`).

/** Rows `recordNotifications` logs per statement. */
const RECORD_CHUNK = 5000;

/** What the helper needs to know about the change, besides who made it and the transaction. */
export interface NotifySpec {
  readonly issueId: string;
  /** The project the issue is in now: the person has to see it. */
  readonly projectId: string;
  readonly type: NotificationType;
  /** The comment, for `commented`. */
  readonly commentId?: string;
  /** Small, per type: `{ from, to }` for `status_changed`. */
  readonly data?: Record<string, unknown>;
  /**
   * Who may get it. `subscribers` (default): the people subscribed to the issue. A user id: that person only, whether
   * or not they are subscribed (for `assigned`: P7 notifies the new assignee, and a person who unsubscribed from an
   * issue by hand still wants to know it was given to them). `userIds`: those people, the same way (for `mentioned`:
   * the mention is aimed at them).
   */
  readonly to?: 'subscribers' | { readonly userId: string } | { readonly userIds: readonly string[] };
  /**
   * Made by a job, not by a person (`reminder`, `due_soon`, #704): the recipient stands as `actor_id`, so nobody is
   * left out for having caused it.
   */
  readonly system?: true;
  /**
   * Kept in `data.key`: a person who already has a notification of this type about the issue with this key gets no
   * second one. For a source that can hear of one thing twice.
   */
  readonly once?: string;
  /** A person not to tell, when `system` names no actor to leave out. */
  readonly except?: string;
}

/** The people who may be notified: one set of user ids, as a derived table `c(user_id)`. */
export function candidates(spec: Pick<NotifySpec, 'issueId' | 'to'>): SQL {
  if (spec.to !== undefined && spec.to !== 'subscribers') {
    if ('userId' in spec.to) return sql`select ${spec.to.userId}::uuid as user_id`;
    // One bind parameter however many people: a text can mention thousands.
    return sql`select e.id::uuid as user_id from jsonb_array_elements_text(${JSON.stringify(spec.to.userIds)}::jsonb) as e(id)`;
  }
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
  { tx, actor, origin, external }: Pick<MutationContext, 'tx' | 'actor' | 'origin' | 'external'>,
  spec: NotifySpec,
): Promise<string[]> {
  // What is imported happened long ago, somewhere else: nobody is told of it.
  if (origin === 'import') return [];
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
  const defaults = defaultNotificationPreference(spec.type);
  // A variable of its own: a template inside the statement would hide its `writeTime` from the write-time check.
  const actorId = spec.system ? sql`c.user_id` : sql`${actor.userId}::uuid`;
  const data = JSON.stringify({
    ...spec.data,
    ...(spec.once !== undefined && { key: spec.once }),
    ...(external?.standIn && { via: external.via }),
  });
  const told =
    spec.once === undefined
      ? sql``
      : sql`and not exists (
        select 1 from ${notification} as n
        where n.issue_id = ${issueId} and n.user_id = c.user_id and n.type = ${type} and n.data->>'key' = ${spec.once})`;
  const result = await tx.execute<{ id: string }>(sql`
    insert into ${notification} (workspace_id, user_id, issue_id, type, actor_id, comment_id, data, created_at)
    select ${workspaceId}, c.user_id, ${issueId}, ${type}, ${actorId},
      ${spec.commentId ?? null}::uuid, ${data}::jsonb, ${writeTime}
    from (${candidates(spec)}) as c
    where ${spec.system || external?.standIn ? sql`true` : sql`c.user_id <> ${actor.userId}::uuid`}
      and ${projectVisibleTo(sql`c.user_id`, sql`${spec.projectId}::uuid`)}
      ${unsubscribed}
      ${spec.except === undefined ? sql`` : sql`and c.user_id <> ${spec.except}::uuid`}
      ${told}
      and coalesce((
        select p.in_app or p.email from ${notificationPreference} as p
        where p.user_id = c.user_id and p.workspace_id = ${workspaceId} and p.type = ${type}),
        ${defaults.in_app || defaults.email})
    order by c.user_id
    returning id`);
  return result.rows.map((row) => row.id);
}

/** Records the `upsert` of the notifications `createNotifications` made: each reaches its owner's devices only. */
export async function recordNotifications(tx: Transaction, ids: readonly string[]): Promise<void> {
  // In chunks: the change writer inserts one `change` row per id in one statement, which breaks at about 7,200 rows
  // (Postgres' limit of 65,535 bind parameters). Same as `notification.mark_all_read`.
  for (let from = 0; from < ids.length; from += RECORD_CHUNK) {
    await changes.upsert(tx, 'notification', ids.slice(from, from + RECORD_CHUNK));
  }
}
