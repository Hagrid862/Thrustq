import { newMentions } from '@thrustq/shared';
import { sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { issueSubscription } from '../../database/schema.js';
import { projectVisibleTo } from '../../permission/visibility.js';
import { changes } from '../change-writer.js';
import type { MutationContext } from '../mutation.js';
import { candidates, createNotifications, recordNotifications } from './notify.js';

// Mentions (#437; P7 to P9): a `mentioned` notification for each person who is **newly** mentioned in a comment or in an
// issue's description, and a subscription for them. The text is parsed by `newMentions` of `@thrustq/shared`: what the
// new text mentions and the old text did not, so an edit that leaves a mention in place tells nobody again, and a
// mention in a code span or block is not a mention.
//
// Who is told is the helper's (`notify.ts`): not the person who wrote it, only people who can see the issue now (an id
// of someone who can't, who left, or who doesn't exist is dropped there, and so is never written to a table with a
// foreign key), and only when their in-app or their email switch for `mentioned` is on.
//
// The subscription is a stored row, `issue_subscription` with `subscribed = true`, made for each mentioned person who
// can see the issue and has no row for it yet. A row that exists is left as it is, so a manual unsubscribe wins over a
// mention (P7), and so does a manual subscribe. This is the one place the server writes a subscription: the other
// automatic rules (creator, assignee, commenter) are computed (data-model.md, `issue_subscription`), but who was
// mentioned can't be: it is in the text, and the text changes.

/** What a mention wrote: the notifications and the subscriptions, to be recorded with the handler's other changes. */
export interface MentionResult {
  readonly notifications: readonly string[];
  readonly subscriptions: readonly string[];
}

const NONE: MentionResult = { notifications: [], subscriptions: [] };

/** What changed: the text before (`''` for a new comment or issue) and after, and where it is. */
export interface MentionSpec {
  readonly issueId: string;
  /** The project the issue is in now. */
  readonly projectId: string;
  readonly before: string;
  readonly after: string;
  /** The comment, when the text is a comment. The description has none. */
  readonly commentId?: string;
}

/**
 * Tells and subscribes the people the change newly mentions. Call it after the handler's own writes and its no-op
 * return, and record the result with `recordMentions`, with its other `changes.*` calls, so the change writer's counter
 * is still the last lock. A text with no new mention costs no statement at all.
 */
export async function notifyMentions(
  context: Pick<MutationContext, 'tx' | 'actor' | 'external'>,
  spec: MentionSpec,
): Promise<MentionResult> {
  if (context.external) return NONE;
  const { tx, actor } = context;
  const mentioned = newMentions(spec.before, spec.after).filter((id) => id !== actor.userId);
  if (mentioned.length === 0) return NONE;

  const to = { userIds: mentioned };
  // Notifications first: a person who is subscribed because of this mention is not a subscriber of this change.
  const notifications = await createNotifications(context, {
    issueId: spec.issueId,
    projectId: spec.projectId,
    type: 'mentioned',
    commentId: spec.commentId,
    to,
  });
  const subscribed = await tx.execute<{ id: string }>(sql`
    insert into ${issueSubscription} (user_id, issue_id, subscribed)
    select c.user_id, ${spec.issueId}::uuid, true
    from (${candidates({ issueId: spec.issueId, to })}) as c
    where c.user_id <> ${actor.userId}::uuid
      and ${projectVisibleTo(sql`c.user_id`, sql`${spec.projectId}::uuid`)}
    on conflict (user_id, issue_id) do nothing
    returning id`);
  return { notifications, subscriptions: subscribed.rows.map((row) => row.id) };
}

/** Records the `upsert` of what `notifyMentions` wrote, each row reaching its owner's devices only. */
export async function recordMentions(tx: Transaction, result: MentionResult): Promise<void> {
  await recordNotifications(tx, result.notifications);
  if (result.subscriptions.length > 0) await changes.upsert(tx, 'issue_subscription', result.subscriptions);
}
