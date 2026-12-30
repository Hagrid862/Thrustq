import { defaultNotificationPreference, newMentions, type PAGE_NOTIFICATION_TYPES } from '@thrustq/shared';
import { type SQL, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import {
  document,
  documentComment,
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
  /** Subscribers who are told of this change another way: the people a comment's mention reached. */
  readonly except?: readonly string[];
}

/** The columns of a subject: one is its id, the other null. */
export function subjectColumns(subject: PageSubject): { initiativeId: SQL; documentId: SQL } {
  return {
    initiativeId: 'initiativeId' in subject ? sql`${subject.initiativeId}::uuid` : sql`null::uuid`,
    documentId: 'documentId' in subject ? sql`${subject.documentId}::uuid` : sql`null::uuid`,
  };
}

/** The ids of a list as rows of `e(id)`: one bind parameter however many there are. */
const listOf = (ids: readonly string[]) => sql`jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) as e(id)`;

/**
 * The people the automatic rules and manual subscribes name, as `c(user_id)`: an initiative's creator, its owner and
 * whoever posted an update of it; a document's creator and whoever has a comment on it, as the web app shows it.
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
    select ${document.creatorId} from ${document} where ${document.id} = ${documentId}
    union
    select ${documentComment.authorId} from ${documentComment}
      where ${documentComment.documentId} = ${documentId} and ${documentComment.deletedAt} is null
    union
    ${manual}`;
}

/** Makes the notifications of one change and returns their ids, for `recordPageNotifications`. */
export async function createPageNotifications(
  context: Pick<MutationContext, 'tx' | 'actor'>,
  spec: PageNotifySpec,
): Promise<string[]> {
  return (await insertPageNotifications(context, spec)).map((row) => row.id);
}

/** `createPageNotifications`, with whom each row is for. */
async function insertPageNotifications(
  { tx, actor }: Pick<MutationContext, 'tx' | 'actor'>,
  spec: PageNotifySpec,
): Promise<{ id: string; user_id: string }[]> {
  const { initiativeId, documentId } = subjectColumns(spec.subject);
  const workspaceId = sql`${actor.workspaceId}::uuid`;
  const type = sql`${spec.type}::text`;
  const direct = spec.to !== undefined && spec.to !== 'subscribers' ? spec.to.userIds : null;
  const candidates =
    direct === null ? subscribers(spec.subject) : sql`select e.id::uuid as user_id from ${listOf(direct)}`;
  const except = spec.except?.length
    ? sql`and c.user_id not in (select e.id::uuid from ${listOf(spec.except)})`
    : sql``;
  const unsubscribed =
    direct === null
      ? sql`and not exists (
        select 1 from ${pageSubscription} as s where s.user_id = c.user_id and not s.subscribed
          and (s.initiative_id = ${initiativeId} or s.document_id = ${documentId}))`
      : sql``;
  const defaults = defaultNotificationPreference(spec.type);
  const actorId = sql`${actor.userId}::uuid`;
  const result = await tx.execute<{ id: string; user_id: string }>(sql`
    insert into ${pageNotification}
      (workspace_id, user_id, initiative_id, document_id, type, actor_id, comment_id, data, created_at)
    select ${workspaceId}, c.user_id, ${initiativeId}, ${documentId}, ${type}, ${actorId},
      ${spec.commentId ?? null}::uuid, ${JSON.stringify(spec.data ?? {})}::jsonb, ${writeTime}
    from (${candidates}) as c
    where c.user_id <> ${actorId}
      and ${pageVisibleTo(sql`c.user_id`, workspaceId, { initiativeId, documentId })}
      ${unsubscribed}
      ${except}
      and coalesce((
        select p.in_app or p.email from ${notificationPreference} as p
        where p.user_id = c.user_id and p.workspace_id = ${workspaceId} and p.type = ${type}),
        ${defaults.in_app || defaults.email})
    order by c.user_id
    returning id, user_id`);
  return result.rows;
}

/** Records the `upsert` of the notifications made: each reaches its owner's devices only. */
export async function recordPageNotifications(tx: Transaction, ids: readonly string[]): Promise<void> {
  for (let from = 0; from < ids.length; from += RECORD_CHUNK) {
    await changes.upsert(tx, 'page_notification', ids.slice(from, from + RECORD_CHUNK));
  }
}

/** What a mention wrote, to be recorded with the handler's other changes; and whom it told. */
export interface PageMentionResult {
  /** The people who got `mentioned`: not one who can't see the document or has its switches off. */
  readonly told: readonly string[];
  readonly notifications: readonly string[];
  readonly subscriptions: readonly string[];
}

/**
 * The people a document's text or one of its comments **newly** mentions get `mentioned`, and a subscription unless they
 * have chosen already (P7 to P9, as `mention.ts` does for an issue). Only people who see the document now.
 */
export async function notifyDocumentMentions(
  context: Pick<MutationContext, 'tx' | 'actor'>,
  spec: { documentId: string; before: string; after: string; commentId?: string },
): Promise<PageMentionResult> {
  const { tx, actor } = context;
  const mentioned = newMentions(spec.before, spec.after).filter((id) => id !== actor.userId);
  if (mentioned.length === 0) return { told: [], notifications: [], subscriptions: [] };

  const subject = { documentId: spec.documentId };
  const made = await insertPageNotifications(context, {
    subject,
    type: 'mentioned',
    commentId: spec.commentId,
    to: { userIds: mentioned },
  });
  const workspaceId = sql`${actor.workspaceId}::uuid`;
  const subscribed = await tx.execute<{ id: string }>(sql`
    insert into ${pageSubscription} (workspace_id, user_id, document_id, subscribed)
    select ${workspaceId}, c.user_id, ${spec.documentId}::uuid, true
    from (select e.id::uuid as user_id from ${listOf(mentioned)}) as c
    where ${pageVisibleTo(sql`c.user_id`, workspaceId, subjectColumns(subject))}
    on conflict (user_id, document_id) do nothing
    returning id`);
  return {
    told: made.map((row) => row.user_id),
    notifications: made.map((row) => row.id),
    subscriptions: subscribed.rows.map((row) => row.id),
  };
}

export async function recordPageMentions(tx: Transaction, result: PageMentionResult): Promise<void> {
  await recordPageNotifications(tx, result.notifications);
  if (result.subscriptions.length > 0) await changes.upsert(tx, 'page_subscription', result.subscriptions);
}
