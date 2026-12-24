import { Injectable } from '@nestjs/common';
import { PUSH_SUBSCRIPTIONS_PER_PERSON, type PushSubscriptionInput } from '@thrustq/shared';
import { and, eq, sql } from 'drizzle-orm';
import { stillValid } from '../auth/session.service.js';
import { Database } from '../database/database.js';
import { pushSubscription, session } from '../database/schema.js';

/** The person's own side of web push (#704): the browsers they turned it on in. */
@Injectable()
export class PushSubscriptions {
  constructor(private readonly database: Database) {}

  /**
   * Keeps a browser's subscription for `userId`, in the session that asked. An endpoint is one browser, so one that
   * another person had turned on there before passes to this one. A person keeps the newest
   * `PUSH_SUBSCRIPTIONS_PER_PERSON`.
   */
  async save(userId: string, sessionId: string, input: PushSubscriptionInput): Promise<void> {
    const { endpoint, keys } = input;
    await this.database.db.transaction(async (tx) => {
      await tx
        .insert(pushSubscription)
        .values({ userId, sessionId, endpoint, p256dh: keys.p256dh, auth: keys.auth })
        .onConflictDoUpdate({
          target: pushSubscription.endpoint,
          set: {
            userId,
            sessionId,
            p256dh: keys.p256dh,
            auth: keys.auth,
            // Asking again keeps the date: nothing made in between is left out. Another person starts from now.
            createdAt: sql`case when ${pushSubscription.userId} = excluded.user_id then ${pushSubscription.createdAt} else now() end`,
          },
        });
      // One whose session ended gets nothing any more, and must not push a working browser out of the limit.
      await tx.execute(sql`
        delete from ${pushSubscription} where ${pushSubscription.userId} = ${userId}::uuid and not exists (
          select 1 from ${session} where ${session.id} = ${pushSubscription.sessionId} and ${stillValid()})`);
      await tx.execute(sql`
        delete from ${pushSubscription} where id in (
          select s.id from ${pushSubscription} as s where s.user_id = ${userId}::uuid
          order by s.created_at desc, s.id desc offset ${PUSH_SUBSCRIPTIONS_PER_PERSON})`);
    });
  }

  /** Removes the person's subscription of this endpoint. Another person's is left, and the answer is the same. */
  async remove(userId: string, endpoint: string): Promise<void> {
    await this.database.db
      .delete(pushSubscription)
      .where(and(eq(pushSubscription.userId, userId), eq(pushSubscription.endpoint, endpoint)));
  }
}
