import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  defaultNotificationPreference,
  type NotificationType,
  type NotificationUnsubscribeResult,
  notificationTypeSchema,
} from '@thrustq/shared';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { ipRateLimitSubject } from '../common/client-ip.js';
import { Database, type Transaction } from '../database/database.js';
import { notificationPreference, workspaceMember } from '../database/schema.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { changes } from '../sync/change-writer.js';
import { UNSUBSCRIBE_KEY, verifyUnsubscribeToken } from './unsubscribe-token.js';

/**
 * At most this many unsubscribes per client IP and ten minutes. A token is a 256-bit MAC, so guessing one is hopeless;
 * the limit keeps an unauthenticated route from being a free way to load the database. It is generous because a mail
 * provider POSTs one-click unsubscribes for all its users from a few shared addresses.
 */
export const UNSUBSCRIBE_LIMIT: RateLimit = { name: 'notification_unsubscribe:ip', limit: 300, windowSeconds: 600 };

/**
 * `POST /api/notifications/unsubscribe` (#445, P11): turns off the email switch the token names, for a person who is not
 * signed in. The token is the whole authority: it names one person and one scope and only the API can sign it, so it
 * cannot be turned into another person's or another type's (`unsubscribe-token.ts`).
 *
 * The switch is written like `notification_preference.set` writes it: the row, and a `notification_preference` change in
 * the same transaction, so the person's devices and their preferences page see it. Only the email switch changes, never
 * the in-app one. A workspace the person has left is skipped without an error: the answer is the same for every genuine
 * token, whether anything changed or not. A wrong or forged token is 404, like an unknown invitation.
 */
@Injectable()
export class UnsubscribeService {
  constructor(
    private readonly database: Database,
    private readonly rateLimiter: RateLimiter,
    @Inject(UNSUBSCRIBE_KEY) private readonly key: Buffer,
  ) {}

  async unsubscribe(token: string, ip: string | undefined): Promise<NotificationUnsubscribeResult> {
    await this.rateLimiter.enforce(UNSUBSCRIBE_LIMIT, ip === undefined ? 'unknown' : ipRateLimitSubject(ip));
    const scope = verifyUnsubscribeToken(this.key, token);
    if (!scope) throw new NotFoundException();

    const types: readonly NotificationType[] = scope.type === 'all' ? notificationTypeSchema.options : [scope.type];
    const memberships = await this.database.db
      .select({ workspaceId: workspaceMember.workspaceId })
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.userId, scope.userId),
          isNull(workspaceMember.removedAt),
          ...(scope.workspaceId === 'all' ? [] : [eq(workspaceMember.workspaceId, scope.workspaceId)]),
        ),
      )
      .orderBy(workspaceMember.workspaceId);

    // One transaction per workspace: each takes its own change counter, so no transaction holds two.
    for (const { workspaceId } of memberships) {
      await this.database.db.transaction((tx) => this.switchOff(tx, scope.userId, workspaceId, types));
    }
    return { status: 'unsubscribed' };
  }

  /** Sets the email switch of each type off, writing only what is not off already. */
  private async switchOff(tx: Transaction, userId: string, workspaceId: string, types: readonly NotificationType[]) {
    const rows = await tx
      .select({ type: notificationPreference.type, email: notificationPreference.email })
      .from(notificationPreference)
      .where(
        and(
          eq(notificationPreference.userId, userId),
          eq(notificationPreference.workspaceId, workspaceId),
          inArray(notificationPreference.type, [...types]),
        ),
      );
    const stored = new Map(rows.map((row) => [row.type, row.email]));
    const ids: string[] = [];
    for (const type of types) {
      const defaults = defaultNotificationPreference(type);
      // Already off (by a row, or by the default of a type with no row): nothing to write, no change to record.
      if (!(stored.get(type) ?? defaults.email)) continue;
      const [written] = await tx
        .insert(notificationPreference)
        .values({ userId, workspaceId, type, inApp: defaults.in_app, email: false })
        .onConflictDoUpdate({
          target: [notificationPreference.userId, notificationPreference.workspaceId, notificationPreference.type],
          set: { email: false },
          setWhere: eq(notificationPreference.email, true),
        })
        .returning({ id: notificationPreference.id });
      if (written) ids.push(written.id);
    }
    // After the writes, so the change counter is the last lock, as for every mutation.
    if (ids.length > 0) await changes.upsert(tx, 'notification_preference', ids);
  }
}
