import { defaultNotificationPreference, type PAGE_NOTIFICATION_TYPES } from '@thrustq/shared';
import { type SQL, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import {
  initiative,
  initiativeUpdate,
  notificationPreference,
  pageNotification,
  pageSubscription,
  writeTime,
} from '../../database/schema.js';
import { pageVisibleTo } from '../../permission/visibility.js';
import { changes } from '../change-writer.js';
import type { MutationContext } from '../mutation.js';

// Notifications about initiatives and documents (#810), made the way `notify.ts` makes an issue's: in the mutation's
// own transaction, never for the person who made the change, only for people who see the subject now, and only while
// their in-app or email switch for the type is on.

/** Rows `recordPageNotifications` logs per statement. */
const RECORD_CHUNK = 5000;

export type PageSubject = { readonly initiativeId: string } | { readonly documentId: string };

export interface PageNotifySpec {
  readonly subject: PageSubject;
  readonly type: (typeof PAGE_NOTIFICATION_TYPES)[number];
  /** A comment of the document, or the initiative's update. */
  readonly commentId?: string;
  readonly data?: Record<string, unknown>;
  /** Who may get it: the subscribers (default), or these people whether or not they are subscribed (a mention). */
  readonly to?: 'subscribers' | { readonly userIds: readonly string[] };
}

/** The columns of a subject: one is its id, the other null. */
export function subjectColumns(subject: PageSubject): { initiativeId: SQL; documentId: SQL } {
  return {
    initiativeId: 'initiativeId' in subject ? sql`${subject.initiativeId}::uuid` : sql`null::uuid`,
    documentId: 'documentId' in subject ? sql`${subject.documentId}::uuid` : sql`null::uuid`,
  };
}

/**
 * The people the automatic rules and manual subscribes name, as `c(user_id)`: an initiative's creator, its owner and
 * whoever posted an update of it.
 */
function subscribers(subject: PageSubject): SQL {
  const { initiativeId, documentId } = subjectColumns(subject);
  const manual = sql`select s.user_id from ${pageSubscription} as s where s.subscribed
    and (s.initiative_id = ${initiativeId} or s.document_id = ${documentId})`;
  return sql`
    select ${initiative.creatorId} as user_id from ${initiative} where ${initiative.id} = ${initiativeId}
    union
    select ${initiative.ownerId} from ${initiative}
      where ${initiative.id} = ${initiativeId} and ${initiative.ownerId} is not null
    union
    select ${initiativeUpdate.authorId} from ${initiativeUpdate}
      where ${initiativeUpdate.initiativeId} = ${initiativeId}
    union
    ${manual}`;
}

/** Makes the notifications of one change and returns their ids, for `recordPageNotifications`. */
export async function createPageNotifications(
  { tx, actor }: Pick<MutationContext, 'tx' | 'actor'>,
  spec: PageNotifySpec,
): Promise<string[]> {
  const { initiativeId, documentId } = subjectColumns(spec.subject);
  const workspaceId = sql`${actor.workspaceId}::uuid`;
  const type = sql`${spec.type}::text`;
  const direct = spec.to !== undefined && spec.to !== 'subscribers' ? spec.to.userIds : null;
  // One bind parameter however many people: a text can mention thousands.
  const candidates =
    direct === null
      ? subscribers(spec.subject)
      : sql`select e.id::uuid as user_id from jsonb_array_elements_text(${JSON.stringify(direct)}::jsonb) as e(id)`;
  const unsubscribed =
    direct === null
      ? sql`and not exists (
        select 1 from ${pageSubscription} as s where s.user_id = c.user_id and not s.subscribed
          and (s.initiative_id = ${initiativeId} or s.document_id = ${documentId}))`
      : sql``;
  const defaults = defaultNotificationPreference(spec.type);
  const actorId = sql`${actor.userId}::uuid`;
  const result = await tx.execute<{ id: string }>(sql`
    insert into ${pageNotification}
      (workspace_id, user_id, initiative_id, document_id, type, actor_id, comment_id, data, created_at)
    select ${workspaceId}, c.user_id, ${initiativeId}, ${documentId}, ${type}, ${actorId},
      ${spec.commentId ?? null}::uuid, ${JSON.stringify(spec.data ?? {})}::jsonb, ${writeTime}
    from (${candidates}) as c
    where c.user_id <> ${actorId}
      and ${pageVisibleTo(sql`c.user_id`, workspaceId, { initiativeId, documentId })}
      ${unsubscribed}
      and coalesce((
        select p.in_app or p.email from ${notificationPreference} as p
        where p.user_id = c.user_id and p.workspace_id = ${workspaceId} and p.type = ${type}),
        ${defaults.in_app || defaults.email})
    order by c.user_id
    returning id`);
  return result.rows.map((row) => row.id);
}

/** Records the `upsert` of the notifications made: each reaches its owner's devices only. */
export async function recordPageNotifications(tx: Transaction, ids: readonly string[]): Promise<void> {
  for (let from = 0; from < ids.length; from += RECORD_CHUNK) {
    await changes.upsert(tx, 'page_notification', ids.slice(from, from + RECORD_CHUNK));
  }
}
