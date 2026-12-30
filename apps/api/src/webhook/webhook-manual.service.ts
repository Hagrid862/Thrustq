import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  WEBHOOK_DELIVERY_LOG_SIZE,
  type WebhookDelivery,
  type WebhookDeliveryList,
  type WebhookDeliveryState,
} from '@thrustq/shared';
import { and, desc, eq, isNotNull, isNull, max, sql } from 'drizzle-orm';
import { CLOCK, type Clock } from '../common/clock.js';
import { Database, type Transaction } from '../database/database.js';
import { type WebhookDeliveryRow, type WebhookRow, webhookDelivery } from '../database/schema.js';
import { PermissionService } from '../permission/permission.service.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { WebhookService } from './webhook.service.js';
import { formerOwners } from './webhook-owners.js';
import { decryptWebhookSecret, WEBHOOK_SECRET_KEY } from './webhook-secret.js';

/**
 * "Send test event" and "Redeliver" (#446) share one limit per webhook: each is a request to somebody's server, made
 * from ours, so an owner can't use it to hammer a receiver. 10 a minute is a person clicking, not a script.
 */
export const WEBHOOK_MANUAL_SEND_LIMIT: RateLimit = {
  name: 'webhook_manual_send:webhook',
  limit: 10,
  windowSeconds: 60,
};

/** The log's entry as the API shows it: what happened, never a body, a signature or the secret. */
export function toWebhookDelivery(row: WebhookDeliveryRow): WebhookDelivery {
  return {
    id: row.id,
    eventId: row.eventId,
    eventType: row.eventType,
    attempt: row.attempt,
    origin: row.origin,
    state: stateOf(row),
    statusCode: row.statusCode,
    error: row.error,
    durationMs: row.durationMs,
    createdAt: row.createdAt.toISOString(),
    attemptedAt: row.attemptedAt?.toISOString() ?? null,
    nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null,
  };
}

function stateOf(row: WebhookDeliveryRow): WebhookDeliveryState {
  if (row.deliveredAt) return 'delivered';
  if (row.error?.startsWith('skipped:')) return 'skipped';
  // Waiting for its turn, or leased while the request is made: the result is written when it is back.
  if (row.nextAttemptAt) return 'waiting';
  return row.error ? 'failed' : 'waiting';
}

/**
 * The delivery log of a webhook, and the two things an owner can ask of it (#446, P12, P13): redeliver an entry and send
 * a test event. Owners only, as the rest of `/api/webhooks`, and for a browser session only.
 *
 * Neither sends a request here. Each queues one row, due now, with its origin (`redeliver` or `ping`), and the
 * `webhook.dispatch` job (`webhook-delivery.service.ts`) picks it up within 10 seconds. So it goes through the same
 * path as every delivery: the lane that has one request in flight per webhook, the signature, and the SSRF guard on the
 * resolved address, which is never bypassed. The answer is the queued entry; the page reads the log again to see the
 * result.
 */
@Injectable()
export class WebhookManual {
  private readonly logger = new Logger(WebhookManual.name);

  constructor(
    private readonly database: Database,
    private readonly webhooks: WebhookService,
    private readonly permissions: PermissionService,
    private readonly rateLimiter: RateLimiter,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(WEBHOOK_SECRET_KEY) private readonly key: Buffer,
  ) {}

  /** `GET /api/webhooks/{webhookId}/deliveries`: the newest `WEBHOOK_DELIVERY_LOG_SIZE` entries, newest first. */
  async list(userId: string, webhookId: string): Promise<WebhookDeliveryList> {
    const actor = await this.webhooks.ownerOfWebhook(this.database.db, userId, webhookId);
    await this.webhooks.find(this.database.db, actor, webhookId);
    const rows = await this.database.db
      .select()
      .from(webhookDelivery)
      .where(eq(webhookDelivery.webhookId, webhookId))
      .orderBy(desc(webhookDelivery.createdAt), desc(webhookDelivery.id))
      .limit(WEBHOOK_DELIVERY_LOG_SIZE);
    return { deliveries: rows.map(toWebhookDelivery) };
  }

  /**
   * `POST /api/webhooks/{webhookId}/ping`: queues a test event (`type: "ping"`, no workspace data). Refused with 409 for
   * a webhook that is off, because the job would close the entry unsent.
   */
  async ping(userId: string, webhookId: string): Promise<WebhookDelivery> {
    return this.queue(userId, webhookId, async (tx) => {
      const [made] = await tx.execute<{ id: string }>(sql`select uuidv7() as id`).then((result) => result.rows);
      return { eventId: made?.id ?? '', eventType: 'ping', origin: 'ping', attempt: 1 };
    });
  }

  /**
   * `POST /api/webhooks/{webhookId}/deliveries/{deliveryId}/redeliver`: sends the event of that entry again, built as the
   * webhook's creator sees it now (like a retry), with the same event id and a new delivery id. One attempt, never
   * retried. A test event is not redelivered (send another), and neither is an event that is still being tried: its
   * retry would take the number the redelivery needs.
   */
  async redeliver(userId: string, webhookId: string, deliveryId: string): Promise<WebhookDelivery> {
    return this.queue(userId, webhookId, async (tx) => {
      const [source] = await tx
        .select()
        .from(webhookDelivery)
        .where(and(eq(webhookDelivery.id, deliveryId), eq(webhookDelivery.webhookId, webhookId)));
      if (!source) throw new NotFoundException();
      if (source.eventType === 'ping')
        throw new ConflictException('A test event can’t be redelivered. Send a new one.');
      const [open] = await tx
        .select({ id: webhookDelivery.id })
        .from(webhookDelivery)
        .where(
          and(
            eq(webhookDelivery.webhookId, webhookId),
            eq(webhookDelivery.eventId, source.eventId),
            isNotNull(webhookDelivery.nextAttemptAt),
            isNull(webhookDelivery.deliveredAt),
          ),
        )
        .limit(1);
      if (open) throw new ConflictException('This event is still being delivered. Wait for it to finish.');
      const [last] = await tx
        .select({ attempt: max(webhookDelivery.attempt) })
        .from(webhookDelivery)
        .where(and(eq(webhookDelivery.webhookId, webhookId), eq(webhookDelivery.eventId, source.eventId)));
      return {
        eventId: source.eventId,
        eventType: source.eventType,
        eventSeq: source.eventSeq,
        origin: 'redeliver',
        attempt: (last?.attempt ?? source.attempt) + 1,
      };
    });
  }

  /**
   * The common part: the owner, the webhook (locked, so the number of an attempt can't be taken twice), the checks that
   * the request can be sent at all, the limit, and the queued row.
   */
  private async queue(
    userId: string,
    webhookId: string,
    plan: (
      tx: Transaction,
    ) => Promise<
      Pick<WebhookDeliveryRow, 'eventId' | 'eventType' | 'origin' | 'attempt'> &
        Partial<Pick<WebhookDeliveryRow, 'eventSeq'>>
    >,
  ): Promise<WebhookDelivery> {
    return this.database.transaction(async (tx) => {
      const actor = await this.webhooks.ownerOfWebhook(tx, userId, webhookId);
      const hook = await this.webhooks.lock(tx, actor, webhookId);
      const entry = await plan(tx);
      await this.assertSendable(tx, hook);
      // After the checks that can refuse, so a refused request doesn't use up the limit; after the owner check, so a
      // member is told 403, not 429.
      await this.rateLimiter.enforce(WEBHOOK_MANUAL_SEND_LIMIT, webhookId, tx);
      const [row] = await tx
        .insert(webhookDelivery)
        .values({ webhookId, ...entry, nextAttemptAt: this.clock.now() })
        .returning();
      if (!row) throw new Error('The delivery was not inserted');
      this.logger.log(`webhook ${webhookId}: ${entry.origin} queued`);
      return toWebhookDelivery(row);
    });
  }

  /** 409 for what the delivery job would refuse anyway, so the owner is told now and not by a silent entry later. */
  private async assertSendable(tx: Transaction, hook: WebhookRow): Promise<void> {
    if (!hook.enabled) throw new ConflictException('This webhook is turned off. Turn it on first.');
    const former = await formerOwners(this.permissions, tx, hook);
    if (former.includes(hook.createdBy))
      throw new ConflictException('The person who made this webhook is no longer an owner. Take it over first.');
    if (former.length > 0)
      throw new ConflictException(
        'Someone who set this webhook’s address or secret is no longer an owner. Turn it off and on again to check the address.',
      );
    if (decryptWebhookSecret(this.key, hook.id, hook.secretEncrypted) === null)
      throw new ConflictException('The signing secret can’t be read any more. Rotate the secret first.');
  }
}
