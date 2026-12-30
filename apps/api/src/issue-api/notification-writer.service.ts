import { Injectable, InternalServerErrorException } from '@nestjs/common';
import {
  type MarkNotificationsReadBody,
  type MarkNotificationsReadResult,
  type MutationEnvelope,
  SYNC_PROTOCOL_VERSION,
} from '@thrustq/shared';
import { type RequestUser, scopedWorkspace } from '../actor/actor-resolver.js';
import { Database } from '../database/database.js';
import { PermissionService } from '../permission/permission.service.js';
import { RateLimiter } from '../rate-limit/rate-limiter.js';
import { PushService } from '../sync/push.service.js';
import { apiClientId, RequestIds } from './idempotency.js';
import { API_WRITE_LIMIT } from './issue-writer.service.js';
import { NotificationReader } from './notification-reader.service.js';
import { rejectionToError } from './rejections.js';

/**
 * `POST /api/notifications/read` (#439): marking notifications read is the sync mutations `notification.mark_read` and
 * `notification.mark_all_read`, run by the push service like every other write of the issue API, so the rules (own rows
 * only, an issue the person can't see is `not_found`, the change log) are the mutations' and never repeated here.
 *
 * It has no `Idempotency-Key`: marking read twice is the same as once. Each push is one workspace, so ids are grouped by
 * workspace and sent as one push each (at most 100 mutations).
 */
@Injectable()
export class NotificationWriter {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly pushes: PushService,
    private readonly limiter: RateLimiter,
    private readonly reader: NotificationReader,
  ) {}

  async markRead(user: RequestUser, body: MarkNotificationsReadBody): Promise<MarkNotificationsReadResult> {
    if (user.credential?.kind === 'api_token') await this.limiter.enforce(API_WRITE_LIMIT, user.credential.id);
    const ids = new RequestIds(user.userId, undefined);
    // A token marks nothing outside its workspace (#716): another one named is 404, and ids elsewhere are skipped.
    const only = scopedWorkspace(user, body.workspace_id);
    if (body.all !== undefined && body.workspace_id !== undefined) {
      const workspaceId = body.workspace_id;
      await this.permissions.assertMember(this.database.db, { userId: user.userId, workspaceId });
      const expected = await this.reader.countMarkAll(this.database.db, user.userId, workspaceId);
      const results = await this.push(user, workspaceId, ids, [
        { name: 'notification.mark_all_read', args: {}, part: 'all' },
      ]);
      return { marked_read: results.applied > 0 ? expected : 0 };
    }

    // Ids: the caller's own unread ones, in the workspaces they are still in. Anything else (someone else's, missing,
    // already read, a workspace they left) is skipped without a word, so a hidden notification answers like a missing one.
    const own = await this.reader.unreadOwn(user.userId, body.ids ?? []);
    const byWorkspace = new Map<string, string[]>();
    for (const row of own) {
      if (only !== undefined && row.workspaceId !== only) continue;
      byWorkspace.set(row.workspaceId, [...(byWorkspace.get(row.workspaceId) ?? []), row.id]);
    }
    let marked = 0;
    for (const [workspaceId, notificationIds] of byWorkspace) {
      const member = await this.permissions.findMembership(this.database.db, { userId: user.userId, workspaceId });
      if (!member) continue;
      const results = await this.push(
        user,
        workspaceId,
        ids,
        notificationIds.map((id) => ({ name: 'notification.mark_read', args: { notification_id: id }, part: id })),
      );
      marked += results.applied;
    }
    return { marked_read: marked };
  }

  /**
   * Pushes the mutations of one workspace. A `not_found` is skipped (the notification is hidden, gone or not the
   * caller's: nobody learns which), another rejection is the API's error, and a mutation that did not run is a 500.
   */
  private async push(
    user: RequestUser,
    workspaceId: string,
    ids: RequestIds,
    mutations: readonly { name: 'notification.mark_read' | 'notification.mark_all_read'; args: object; part: string }[],
  ): Promise<{ applied: number }> {
    const envelopes: MutationEnvelope[] = mutations.map((mutation) => ({
      mutation_id: ids.mutation(mutation.part),
      name: mutation.name,
      args: mutation.args as Record<string, unknown>,
    }));
    const entries = await this.pushes.push(user.userId, {
      protocol_version: SYNC_PROTOCOL_VERSION,
      workspace_id: workspaceId,
      client_id: apiClientId(user.userId),
      mutations: envelopes,
    });
    let applied = 0;
    for (const entry of entries) {
      if (entry.status === 'error') throw new InternalServerErrorException('Something went wrong');
      if (entry.status === 'applied') applied++;
      else if (entry.code !== 'not_found') throw rejectionToError(entry);
    }
    if (entries.length < envelopes.length) throw new InternalServerErrorException('Something went wrong');
    return { applied };
  }
}
