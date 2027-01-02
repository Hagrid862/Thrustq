import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  WEBHOOK_EDITOR_NOT_OWNER_REASON,
  type WebhookDeliveryEvent,
  type WebhookDeliveryOrigin,
  type WebhookEvent,
} from '@thrustq/shared';
import { and, asc, eq, gt, isNotNull, isNull, lte, min, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CLOCK, type Clock } from '../common/clock.js';
import { CONFIG, type Config } from '../config/config.js';
import { type Client, Database, type Transaction } from '../database/database.js';
import {
  activityEvent,
  change,
  issue,
  project,
  team,
  type WebhookRow,
  webhook,
  webhookDelivery,
  workspace,
  workspaceCounter,
} from '../database/schema.js';
import { defineJob } from '../jobs/job.js';
import { Jobs } from '../jobs/jobs.js';
import { MailService } from '../mail/mail.service.js';
import { captureError } from '../monitoring/monitoring.js';
import { PermissionService } from '../permission/permission.service.js';
import { systemResolver } from './ssrf-guard.js';
import { chatBody } from './webhook-chat.js';
import { eventOfKind } from './webhook-events.js';
import { type LaneCandidate, WebhookLanes } from './webhook-lanes.js';
import { formerOwners } from './webhook-owners.js';
import { type WebhookEventSource, type WebhookPayload, WebhookPayloads } from './webhook-payload.js';
import {
  type ResourcePayload,
  resourceChat,
  resourceEvents,
  resourceOfEvent,
  resourcePayload,
} from './webhook-resources.js';
import {
  holdSeconds,
  nextAttemptAt,
  WEBHOOK_FAILURE_LIMIT,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_RATE_LIMIT_PATIENCE_SECONDS,
} from './webhook-schedule.js';
import { eventsOfTeam } from './webhook-scope.js';
import { decryptWebhookSecret, WEBHOOK_SECRET_KEY } from './webhook-secret.js';
import { type SendRequest, type SendResult, send } from './webhook-sender.js';
import { signatureHeader } from './webhook-signature.js';

// The delivery of webhooks (#443, epic #56, P12, P13). One scheduled job, `webhook.dispatch`, every 10 seconds, on one
// API instance at a time (`singleton`), in three steps that are each safe to run again:
//
//   1. creators: a webhook whose creator, or whoever last set its address or secret, is no longer an owner of the
//      workspace is turned off (P12).
//   2. fan-out: the change log is read after each webhook's cursor (`webhook.change_seq`). Every Activity entry written
//      since, whose kind is an event the webhook asked for, in the webhook's team, makes a `webhook_delivery` row for
//      attempt 1, due now. The mutation handlers know nothing about webhooks: the events come from the log after the
//      commit, and sync push is not slowed by them.
//   3. send: the due rows, one webhook at a time per lane (a webhook has one request in flight), several webhooks in
//      parallel (`webhook-lanes.ts`). The lanes outlive the run: they go on until nothing is due, and the next runs
//      only add what has become due. An attempt builds the payload as the creator, signs it with the decrypted secret,
//      and sends it through the SSRF guard. A failure writes the next attempt as a new row, due by the retry schedule
//      (8 attempts over about 24 hours); an event that fails all of them is given up, and 20 events in a row given up
//      turn the webhook off. A `429` is not a failure: the same row waits, and the whole webhook with it.
//
// A webhook that an owner paused (`enabled` false, no `disabled_reason`) keeps its rows until it is turned on again.
//
// An owner's "Redeliver" and "Send test event" (#446, `webhook-manual.service.ts`) only queue a row, with origin
// `redeliver` or `ping`, due now. The same job picks it up, so it goes through this very path: the lane (one request in
// flight per webhook), the lease, the signature and the SSRF guard. A manual row is one attempt: it has no retry and
// it does not touch the count of failures in a row, in either direction.
//

// Nothing here logs a secret, a signature, a body, or what a receiver answered.

export const webhookDispatchJob = defineJob({
  name: 'webhook.dispatch',
  payload: z.strictObject({}),
  // The next run is the retry: it picks up whatever is due.
  retry: { limit: 0, delaySeconds: 10, backoff: false },
  // A run waits at most its budget (5 seconds) for what it started; the rest goes on without it.
  timeoutSeconds: 30,
  // Two runs at once would race for the same rows and the same cursors.
  concurrency: 'singleton',
});

/** Six fields: the first is seconds. */
export const WEBHOOK_DISPATCH_CRON = '*/10 * * * * *';
/** Change rows one webhook reads in one step. A larger backlog is read by the next steps and runs. */
export const WEBHOOK_CHANGE_BATCH = 500;
/** Steps of fan-out per webhook and run. */
export const WEBHOOK_FAN_OUT_STEPS = 4;
/** Webhooks that send at the same time, the slow ones not counted. */
export const WEBHOOK_LANES = 8;
/** Slow webhooks that send at the same time: however many there are, they never take the lanes of the others. */
export const WEBHOOK_SLOW_LANES = 8;
/** A request that takes this long makes its webhook slow, until one is faster. */
export const WEBHOOK_SLOW_MS = 2_000;
/**
 * A run waits this long (real time) for what is being sent, then ends and leaves the lanes to it. Shorter than the 10
 * seconds between two runs, so that runs do not pile up in the queue (a `singleton` queue holds any number of waiting
 * jobs), and new events are read while a backlog is still being sent.
 */
export const WEBHOOK_RUN_BUDGET_MS = 5_000;
/** Attempts of one webhook in one visit of a lane. A webhook with more due goes to the back of the line, so a backlog can't hold every lane. */
export const WEBHOOK_ATTEMPTS_PER_VISIT = 5;
/** How long an attempt that was started owns its row. A crashed run's row is picked up again after it. */
export const WEBHOOK_LEASE_SECONDS = 120;

export const REASON_CREATOR_NOT_OWNER = 'The person who made this webhook is no longer an owner of the workspace.';
export const REASON_EDITOR_NOT_OWNER = WEBHOOK_EDITOR_NOT_OWNER_REASON;
export const REASON_SECRET_UNREADABLE =
  "The signing secret can't be read any more because the server's key changed. Rotate the secret, then turn the webhook back on.";
export const reasonTooManyFailures = (limit: number) =>
  `${limit} events in a row failed every delivery attempt. Check the receiver, then turn the webhook back on.`;

/** Sends one request. Injectable, so a test chooses the resolver and the address rules. */
export const WEBHOOK_SENDER = Symbol('WEBHOOK_SENDER');
export type WebhookSender = (request: SendRequest) => Promise<SendResult>;

/** The sender of the API: the system resolver, and the guard of this environment (loopback only outside production). */
export function createWebhookSender(config: Pick<Config, 'NODE_ENV'>): WebhookSender {
  const production = config.NODE_ENV === 'production';
  return (request) => send(request, { resolve: systemResolver, production, allowLoopback: !production });
}

export interface DispatchResult {
  /** Webhooks turned off because their creator is no longer an owner. */
  readonly creatorsDisabled: number;
  /** Deliveries made for new events. */
  readonly queued: number;
  /** Attempts started while the run was waiting. */
  readonly attempted: number;
}

interface DueDelivery {
  readonly id: string;
  readonly webhookId: string;
  readonly eventId: string;
  readonly eventType: WebhookDeliveryEvent;
  readonly eventSeq: number | null;
  readonly origin: WebhookDeliveryOrigin;
  readonly attempt: number;
  /** When it was due, before the claim moved it: what a row that is not sent after all goes back to. */
  readonly dueAt: Date | null;
}

interface Claim extends DueDelivery {
  /** The webhook's `sending_until` that this claim set, and only this claim clears. */
  readonly lease: Date;
}

/**
 * The delivery's bookkeeping (the cursor, the failure count) is not a change of the webhook: `updated_at` is when an
 * owner, or a server turning it off, last changed it, so it must not move on every run.
 */
const keepUpdatedAt = sql`${webhook.updatedAt}`;

/** Not paused by an owner. One the server turned off is not paused: what still waits for it is given up. */
const notPaused = or(eq(webhook.enabled, true), isNotNull(webhook.disabledReason));

/** No request of the webhook is being made. */
const notSending = (now: Date) => or(isNull(webhook.sendingUntil), lte(webhook.sendingUntil, now));

const hostOf = (url: string) => URL.parse(url)?.hostname ?? 'the receiver';

@Injectable()
export class WebhookDelivery implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookDelivery.name);
  /** Change rows read per step. A test lowers it to cross the edge of a step. */
  changeBatch = WEBHOOK_CHANGE_BATCH;
  /** As `changeBatch`: a test lowers these to not wait seconds. */
  slowMs = WEBHOOK_SLOW_MS;
  runBudgetMs = WEBHOOK_RUN_BUDGET_MS;
  private attempted = 0;
  private readonly appUrl: string;
  private readonly lanes = new WebhookLanes({
    lanes: WEBHOOK_LANES,
    slowLanes: WEBHOOK_SLOW_LANES,
    due: () => this.due(),
    visit: (webhookId) => this.visit(webhookId),
    failed: (error) => this.report('sending', error),
  });

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly payloads: WebhookPayloads,
    private readonly mail: MailService,
    private readonly jobs: Jobs,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(WEBHOOK_SECRET_KEY) private readonly key: Buffer,
    @Inject(WEBHOOK_SENDER) private readonly sender: WebhookSender,
    @Inject(CONFIG) config: Config,
  ) {
    this.appUrl = config.PUBLIC_APP_URL;
  }

  onModuleInit() {
    this.jobs.register(webhookDispatchJob, async (_payload, { signal }) => void (await this.run(signal)), {
      cron: WEBHOOK_DISPATCH_CRON,
      timeZone: 'UTC',
    });
  }

  async onModuleDestroy() {
    await this.lanes.stop();
  }

  /** One run of the job. Idempotent: a second run right after finds nothing to do. */
  async run(signal?: AbortSignal): Promise<DispatchResult> {
    const creatorsDisabled = await this.disableWebhooksOfNonOwners();
    const queued = await this.fanOut(signal);
    const before = this.attempted;
    if (!signal?.aborted) this.lanes.fill();
    let timer: NodeJS.Timeout | undefined;
    const budget = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.runBudgetMs);
    });
    await Promise.race([this.idle(), budget]);
    clearTimeout(timer);
    return { creatorsDisabled, queued, attempted: this.attempted - before };
  }

  /** Resolves once nothing is being sent and nothing is due. */
  idle(): Promise<void> {
    return this.lanes.idle();
  }

  // --- 1. Creators ------------------------------------------------------------------------------------------------------

  /**
   * P12: "if the creator stops being an owner or a member, the webhook is disabled". Read as: the webhook acts with an
   * owner's visibility, so when the creator is not a current **owner** of the workspace (removed, left, or made a
   * member), it is turned off. Done by the job rather than on every membership change, so that one place covers every
   * way of losing the role (a demotion, a removal, a workspace the person left) and no membership code knows webhooks.
   * The same goes for the owner who last set the address or the secret: they chose where it sends.
   */
  private async disableWebhooksOfNonOwners(): Promise<number> {
    const enabled = await this.database.db.select().from(webhook).where(eq(webhook.enabled, true));
    let disabled = 0;
    for (const hook of enabled) {
      if (await this.disableIfNotOwned(hook)) disabled++;
    }
    return disabled;
  }

  /** `null` when everybody who answers for the webhook is an owner; else whether this call turned it off. */
  private async disableIfNotOwned(hook: WebhookRow): Promise<boolean | null> {
    const former = await formerOwners(this.permissions, this.database.db, hook);
    if (former.length === 0) return null;
    const reason = former.includes(hook.createdBy) ? REASON_CREATOR_NOT_OWNER : REASON_EDITOR_NOT_OWNER;
    return this.disable(hook.id, reason, hook);
  }

  // --- 2. Fan-out -------------------------------------------------------------------------------------------------------

  private async fanOut(signal?: AbortSignal): Promise<number> {
    const hooks = await this.database.db
      .select({ id: webhook.id })
      .from(webhook)
      .where(eq(webhook.enabled, true))
      .orderBy(asc(webhook.id));
    let queued = 0;
    for (const { id } of hooks) {
      // One webhook that can't be read keeps nothing from the others: it is tried again by the next run.
      try {
        for (let step = 0; step < WEBHOOK_FAN_OUT_STEPS && !signal?.aborted; step++) {
          const result = await this.fanOutStep(id);
          queued += result.queued;
          if (!result.more) break;
        }
      } catch (error) {
        this.report(`webhook ${id}: fan out`, error);
      }
    }
    return queued;
  }

  /**
   * Reads the next stretch of the change log for one webhook, queues the attempts it makes, and moves the cursor, in
   * one transaction. The webhook row is locked, so a second runner can't read the same stretch.
   *
   * `seq` of a workspace has no gaps and commits in order (`change-writer.ts`), so reading `(cursor, last_seq]` misses
   * nothing and reads nothing twice. A change row counts as the creation of its Activity entry only when it was written
   * in the same transaction (`change.created_at = activity_event.created_at`, both the write time of that transaction,
   * `writeTime` in `schema.ts`): the move of an issue writes its old entries again for the clients that see its new project, and
   * those must not be sent again as events. What has no Activity is read from its own change rows
   * (`webhook-resources.ts`).
   */
  private async fanOutStep(webhookId: string, within?: Transaction): Promise<{ queued: number; more: boolean }> {
    const step = async (tx: Transaction) => {
      const [hook] = await tx
        .select()
        .from(webhook)
        .where(and(eq(webhook.id, webhookId), eq(webhook.enabled, true)))
        .for('update');
      if (!hook) return { queued: 0, more: false };
      const [counter] = await tx
        .select({ lastSeq: workspaceCounter.lastSeq })
        .from(workspaceCounter)
        .where(eq(workspaceCounter.workspaceId, hook.workspaceId));
      const last = counter?.lastSeq ?? 0;
      // A webhook from before delivery existed starts now, never at the beginning of the history.
      if (hook.changeSeq === null) {
        await tx.update(webhook).set({ changeSeq: last, updatedAt: keepUpdatedAt }).where(eq(webhook.id, hook.id));
        return { queued: 0, more: false };
      }
      const from = hook.changeSeq;
      if (last <= from) return { queued: 0, more: false };
      // The end of this stretch, over every kind of change, so the cursor passes the rows that are no event.
      const edge = await tx
        .select({ seq: change.seq })
        .from(change)
        .where(and(eq(change.workspaceId, hook.workspaceId), gt(change.seq, from), lte(change.seq, last)))
        .orderBy(asc(change.seq))
        .limit(1)
        .offset(this.changeBatch - 1);
      const to = edge[0]?.seq ?? last;

      const rows = await tx
        .select({
          eventId: activityEvent.id,
          kind: activityEvent.kind,
          // The entry's first change row: what orders the events for the receiver.
          seq: sql<number>`min(${change.seq})`.mapWith(Number),
        })
        .from(change)
        .innerJoin(activityEvent, eq(activityEvent.id, change.entityId))
        .where(
          and(
            eq(change.workspaceId, hook.workspaceId),
            eq(change.entity, 'activity_event'),
            // An entry of an issue in the trash is recorded as deleted: only the one that says so is read then.
            or(eq(change.op, 'upsert'), and(eq(change.op, 'delete'), eq(activityEvent.kind, 'deleted'))),
            gt(change.seq, from),
            lte(change.seq, to),
            sql`${change.createdAt} = ${activityEvent.createdAt}`,
          ),
        )
        .groupBy(activityEvent.id, activityEvent.kind)
        .orderBy(sql`min(${change.seq})`);
      const wanted = rows.flatMap((row) => {
        const type = eventOfKind(row.kind);
        return type && hook.events.includes(type) ? [{ ...row, type }] : [];
      });
      const ofIssues = hook.teamId ? await eventsOfTeam(tx, hook.teamId, wanted) : wanted;
      const others = await resourceEvents(tx, hook.workspaceId, from, to, hook.events);
      const inScope = [
        ...ofIssues,
        ...(hook.teamId ? others.filter((event) => event.teamId === hook.teamId) : others),
      ].sort((a, b) => a.seq - b.seq);
      if (inScope.length > 0) {
        const now = this.clock.now();
        await tx
          .insert(webhookDelivery)
          .values(
            inScope.map((row) => ({
              webhookId: hook.id,
              eventId: row.eventId,
              eventType: row.type,
              eventSeq: row.seq,
              attempt: 1,
              nextAttemptAt: now,
            })),
          )
          .onConflictDoNothing();
      }
      await tx.update(webhook).set({ changeSeq: to, updatedAt: keepUpdatedAt }).where(eq(webhook.id, hook.id));
      return { queued: inScope.length, more: to < last };
    };
    return within ? step(within) : this.database.transaction(step);
  }

  /**
   * Queues all there is for a webhook that an owner is about to pause, in the caller's transaction: what happened while
   * it was on is sent when it is turned on again, what happens from now on is not.
   */
  async queueBeforePause(tx: Transaction, webhookId: string): Promise<void> {
    while ((await this.fanOutStep(webhookId, tx)).more);
  }

  /**
   * Closes every row of the webhook that still waits: it is not sent. A `429`'s count ends with them. A row dropped for
   * another team says so; one dropped because the webhook is off keeps the failure it already had.
   */
  async giveUpWaiting(tx: Transaction, webhookId: string, because?: 'team_changed'): Promise<void> {
    const error = because ? `skipped:${because}` : sql`coalesce(${webhookDelivery.error}, 'skipped:webhook_disabled')`;
    await tx
      .update(webhookDelivery)
      .set({ nextAttemptAt: null, error })
      .where(
        and(
          eq(webhookDelivery.webhookId, webhookId),
          isNotNull(webhookDelivery.nextAttemptAt),
          isNull(webhookDelivery.deliveredAt),
        ),
      );
    await this.endLimitIfNothingWaits(tx, webhookId);
  }

  /**
   * The 24 hours of a `429` are counted while something the receiver refused is still to be sent. With nothing waiting,
   * the next `429` starts them again. `held_until` stays: it is what the receiver asked for.
   */
  private async endLimitIfNothingWaits(client: Client, webhookId: string): Promise<void> {
    await client
      .update(webhook)
      .set({ limitedSince: null, updatedAt: keepUpdatedAt })
      .where(
        and(
          eq(webhook.id, webhookId),
          isNotNull(webhook.limitedSince),
          sql`not exists (select 1 from ${webhookDelivery} where ${webhookDelivery.webhookId} = ${webhookId}
            and ${webhookDelivery.origin} = 'schedule' and ${webhookDelivery.nextAttemptAt} is not null
            and ${webhookDelivery.deliveredAt} is null)`,
        ),
      );
  }

  // --- 3. Send ----------------------------------------------------------------------------------------------------------

  /** The webhooks with something that can be sent now, the one that has waited longest first. */
  private async due(): Promise<LaneCandidate[]> {
    const now = this.clock.now();
    return this.database.db
      .select({ id: webhook.id, slow: webhook.slow })
      .from(webhookDelivery)
      .innerJoin(webhook, eq(webhook.id, webhookDelivery.webhookId))
      .where(
        and(
          isNotNull(webhookDelivery.nextAttemptAt),
          lte(webhookDelivery.nextAttemptAt, now),
          isNull(webhookDelivery.deliveredAt),
          notPaused,
          notSending(now),
          // A manual send does not wait for the end of a `429`'s wait: an owner asked for it now.
          or(isNull(webhook.heldUntil), lte(webhook.heldUntil, now), ne(webhookDelivery.origin, 'schedule')),
        ),
      )
      .groupBy(webhook.id)
      .orderBy(asc(min(webhookDelivery.nextAttemptAt)), asc(webhook.id));
  }

  /** One turn of a webhook in a lane: a few of its due rows, one after the other. */
  private async visit(webhookId: string): Promise<boolean> {
    let sent = false;
    for (let turn = 0; turn < WEBHOOK_ATTEMPTS_PER_VISIT && !this.lanes.stopping; turn++) {
      const claimed = await this.claim(webhookId);
      if (!claimed) break;
      this.attempted++;
      sent = true;
      let result: SendResult | null = null;
      try {
        result = await this.attempt(claimed);
      } catch (error) {
        // The row keeps its lease and is tried again after it.
        this.report(`webhook ${webhookId}: attempt`, error);
      } finally {
        await this.database.db
          .update(webhook)
          .set({ sendingUntil: null, updatedAt: keepUpdatedAt })
          .where(and(eq(webhook.id, webhookId), eq(webhook.sendingUntil, claimed.lease)));
      }
      // A slow or a limiting receiver gets one request a turn.
      if (result && (result.statusCode === 429 || result.durationMs >= this.slowMs)) break;
    }
    return sent;
  }

  /** Only the kind of error is logged: its message is Node's or the database's, and could name an address. */
  private report(what: string, error: unknown): void {
    this.logger.error(`${what} failed to run: ${error instanceof Error ? error.constructor.name : 'error'}`);
    captureError(error, { source: 'webhook' });
  }

  /**
   * The oldest due row of the webhook, a manual send first, leased: its `next_attempt_at` and the webhook's
   * `sending_until` move `WEBHOOK_LEASE_SECONDS` ahead, so nothing else (another API instance too) sends for this webhook
   * while the request is made, and a run that dies leaves it to be picked up again. No lock is held while the request is
   * made. The webhook is locked before its row: the order every writer of both takes them in.
   */
  private async claim(webhookId: string): Promise<Claim | null> {
    const now = this.clock.now();
    const lease = new Date(now.getTime() + WEBHOOK_LEASE_SECONDS * 1000);
    return this.database.transaction(async (tx) => {
      const [hook] = await tx
        .select({ heldUntil: webhook.heldUntil })
        .from(webhook)
        .where(and(eq(webhook.id, webhookId), notPaused, notSending(now)))
        .for('update');
      if (!hook) return null;
      const held = hook.heldUntil !== null && hook.heldUntil > now;
      const [row] = await tx
        .select({
          id: webhookDelivery.id,
          webhookId: webhookDelivery.webhookId,
          eventId: webhookDelivery.eventId,
          eventType: webhookDelivery.eventType,
          eventSeq: webhookDelivery.eventSeq,
          origin: webhookDelivery.origin,
          attempt: webhookDelivery.attempt,
          dueAt: webhookDelivery.nextAttemptAt,
        })
        .from(webhookDelivery)
        .where(
          and(
            eq(webhookDelivery.webhookId, webhookId),
            isNotNull(webhookDelivery.nextAttemptAt),
            lte(webhookDelivery.nextAttemptAt, now),
            isNull(webhookDelivery.deliveredAt),
            held ? ne(webhookDelivery.origin, 'schedule') : undefined,
          ),
        )
        .orderBy(
          asc(sql`${webhookDelivery.origin} = 'schedule'`),
          asc(webhookDelivery.nextAttemptAt),
          asc(webhookDelivery.id),
        )
        .limit(1)
        .for('update', { skipLocked: true });
      if (!row) return null;
      await tx.update(webhookDelivery).set({ nextAttemptAt: lease }).where(eq(webhookDelivery.id, row.id));
      await tx.update(webhook).set({ sendingUntil: lease, updatedAt: keepUpdatedAt }).where(eq(webhook.id, webhookId));
      return { ...row, lease };
    });
  }

  /**
   * One attempt of one delivery: the checks, the payload as the creator, the signature, the request, the record. Null
   * when no request was made.
   */
  private async attempt(delivery: Claim): Promise<SendResult | null> {
    // The row still holds this claim's lease. An owner's change since the claim may have dropped it (another team, a
    // take-over), and what was dropped is neither sent nor put back.
    const stillClaimed = and(eq(webhookDelivery.id, delivery.id), eq(webhookDelivery.nextAttemptAt, delivery.lease));
    const [found] = await this.database.db
      .select({ hook: webhook })
      .from(webhook)
      .innerJoin(webhookDelivery, and(eq(webhookDelivery.webhookId, webhook.id), stillClaimed))
      .where(eq(webhook.id, delivery.webhookId));
    // Dropped, or the webhook was deleted and the row went with it.
    if (!found) return null;
    const { hook } = found;
    if (!hook.enabled) {
      // Paused since the claim: the row waits. Turned off by the server: it is given up.
      if (hook.disabledReason === null) {
        await this.database.db.update(webhookDelivery).set({ nextAttemptAt: delivery.dueAt }).where(stillClaimed);
      } else await this.close(delivery, 'skipped:webhook_disabled');
      return null;
    }
    if ((await this.disableIfNotOwned(hook)) !== null) return null;
    const secret = decryptWebhookSecret(this.key, hook.id, hook.secretEncrypted);
    if (secret === null) {
      await this.disable(hook.id, REASON_SECRET_UNREADABLE);
      return null;
    }
    const payload = await this.payloadOf(hook, delivery);
    if ('skipped' in payload) {
      await this.close(delivery, `skipped:${payload.skipped}`);
      return null;
    }

    const message =
      hook.format === 'json' ? { body: JSON.stringify(payload) } : await this.chatMessageOf(hook, payload);
    if ('skipped' in message) {
      await this.close(delivery, `skipped:${message.skipped}`);
      return null;
    }
    const { body } = message;
    const timestamp = Math.floor(this.clock.now().getTime() / 1000);
    const attemptedAt = this.clock.now();
    const result = await this.sender({
      url: hook.url,
      body,
      headers: {
        'Thrustq-Signature': signatureHeader(secret, timestamp, body),
        'Thrustq-Event': delivery.eventType,
        'Thrustq-Delivery': delivery.id,
      },
    });
    await this.record(hook, delivery, result, attemptedAt);
    return result;
  }

  /**
   * The payload as a chat message (#707). A chat channel has readers the webhook's maker did not pick one by one, so an
   * issue of a private project, or of any project of a private team, is left out unless an owner chose to include it,
   * asked of the project the issue is in now. The move that took an issue out of a team names no issue to say anything
   * about, and is left out too.
   */
  private async chatMessageOf(
    hook: WebhookRow,
    payload: Exclude<Awaited<ReturnType<WebhookDelivery['payloadOf']>>, { skipped: string }>,
  ): Promise<{ body: string } | { skipped: 'left_team' | 'private_project' | 'gone' }> {
    const format = hook.format as Exclude<WebhookRow['format'], 'json'>;
    if (payload.type === 'ping') return { body: chatBody(format, { type: 'ping', actor: null, issue: null }) };
    if (resourceOfEvent(payload.type)) {
      const about = await resourceChat(this.database.db, this.appUrl, hook, payload as ResourcePayload);
      if ('skipped' in about) return about;
      return {
        body: chatBody(format, {
          type: payload.type,
          actor: payload.actor?.name ?? null,
          issue: null,
          resource: about.resource,
          comment: about.excerpt,
        }),
      };
    }
    const data = payload.data as {
      issue: { id: string; key: string; title?: string };
      changes?: readonly { field: string; to?: unknown }[];
      comment?: { body?: string; external_author?: string | null };
    };
    const { id, key, title } = data.issue;
    const deleted = payload.type === 'issue.deleted';
    if (title === undefined && !deleted) return { skipped: 'left_team' };
    const [found] = await this.database.db
      .select({ access: project.access, teamAccess: team.access, slug: workspace.slug })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .innerJoin(team, eq(team.id, project.teamId))
      .innerJoin(workspace, eq(workspace.id, project.workspaceId))
      .where(eq(issue.id, id));
    const isPrivate = found?.access === 'private' || found?.teamAccess === 'private';
    if (!found || (isPrivate && !hook.includePrivate)) return { skipped: 'private_project' };
    let thread: 'resolved' | 'reopened' | undefined;
    if (payload.type === 'comment.updated') {
      const [event] = await this.database.db
        .select({ kind: activityEvent.kind })
        .from(activityEvent)
        .where(eq(activityEvent.id, payload.id));
      if (event?.kind === 'comment_resolved') thread = 'resolved';
      else if (event?.kind === 'comment_unresolved') thread = 'reopened';
    }
    // A comment from GitHub by someone who is no member is not said to be the member's it is recorded under.
    const outsider = payload.type === 'comment.created' ? data.comment?.external_author : null;
    return {
      body: chatBody(format, {
        type: payload.type,
        thread,
        actor: outsider ? `${outsider} on GitHub` : (payload.actor?.name ?? null),
        // The title of a deleted issue is not repeated to a channel.
        issue: { key, title: title ?? '', url: `${this.appUrl}/${found.slug}/issue/${key}` },
        changes: data.changes,
        comment: data.comment?.body,
      }),
    };
  }

  /**
   * What is sent for this attempt. An event is read from the change log and built as the creator sees it now. The
   * `ping` of "Send test event" is about no issue: it carries only the id of the webhook, so there is nothing to hide.
   */
  private async payloadOf(
    hook: WebhookRow,
    delivery: DueDelivery,
  ): Promise<
    | (Omit<WebhookPayload, 'type' | 'actor'> & { type: WebhookDeliveryEvent; actor?: WebhookPayload['actor'] })
    | { skipped: 'gone' | 'not_visible' | 'left_team' }
  > {
    if (delivery.eventType === 'ping') {
      return {
        id: delivery.eventId,
        type: 'ping',
        created_at: this.clock.now().toISOString(),
        workspace_id: hook.workspaceId,
        data: { webhook_id: hook.id },
      };
    }
    if (resourceOfEvent(delivery.eventType)) {
      const receiver = { creatorId: hook.createdBy, workspaceId: hook.workspaceId, teamId: hook.teamId };
      const event = { ...delivery, eventType: delivery.eventType };
      const built = await resourcePayload(this.database, this.permissions, receiver, event);
      return 'skipped' in built ? built : built.payload;
    }
    const source = await this.eventOf(delivery.eventId, delivery.eventType, delivery.eventSeq);
    if (!source) return { skipped: 'gone' };
    const built = await this.payloads.build(hook.createdBy, hook.workspaceId, source, hook.teamId);
    return 'skipped' in built ? built : built.payload;
  }

  private async eventOf(eventId: string, type: WebhookEvent, seq: number | null): Promise<WebhookEventSource | null> {
    const [row] = await this.database.db
      .select({
        id: activityEvent.id,
        kind: activityEvent.kind,
        issueId: activityEvent.issueId,
        commentId: activityEvent.commentId,
        data: activityEvent.data,
        actorId: activityEvent.actorId,
        createdAt: activityEvent.createdAt,
      })
      .from(activityEvent)
      .where(eq(activityEvent.id, eventId));
    return row ? { ...row, type, seq } : null;
  }

  /** The row has no further attempt: it was not sent, for a reason that is not a failure of the receiver. */
  private async close(delivery: DueDelivery, reason: string): Promise<void> {
    await this.database.db
      .update(webhookDelivery)
      .set({ nextAttemptAt: null, error: reason })
      .where(eq(webhookDelivery.id, delivery.id));
    await this.endLimitIfNothingWaits(this.database.db, delivery.webhookId);
  }

  /**
   * Writes what the attempt did, and what follows: delivered, the next attempt, given up, or, after a `429`, the same row
   * again once the webhook's wait is over. That row keeps the time it was due, so it is still the first to go.
   */
  private async record(hook: WebhookRow, delivery: DueDelivery, result: SendResult, attemptedAt: Date): Promise<void> {
    const now = this.clock.now();
    const delivered = result.error === null;
    // A redelivery and a test event are one attempt each: no retry, no wait, and no count toward the events given up.
    const scheduled = delivery.origin === 'schedule';
    let givenUp = false;
    let failures = 0;
    await this.database.transaction(async (tx) => {
      // Locked and read again: an owner may have changed it during the request.
      const [current] = await tx.select().from(webhook).where(eq(webhook.id, hook.id)).for('update');
      if (!current) return;
      // What an address that was changed meanwhile answered says nothing about the new one.
      const sameReceiver = current.url === hook.url;
      const limited = scheduled && sameReceiver && result.statusCode === 429;
      const limitedSince = current.limitedSince ?? now;
      const limitedFor = (now.getTime() - limitedSince.getTime()) / 1000;
      // The receiver's wait is honoured however long it has been limiting; only for 24 hours is the attempt kept.
      const heldUntil = limited
        ? new Date(now.getTime() + holdSeconds(result.retryAfterSeconds, limitedFor) * 1000)
        : null;
      const spared = limited && limitedFor < WEBHOOK_RATE_LIMIT_PATIENCE_SECONDS;
      // Given another team during the request: what was chosen for the old one is not tried again.
      const rescoped = current.teamId !== null && current.teamId !== hook.teamId;
      const over = delivered || !scheduled || rescoped;
      const next = over || spared ? null : nextAttemptAt(delivery.attempt, now);
      givenUp = !over && !spared && next === null && delivery.attempt >= WEBHOOK_MAX_ATTEMPTS;
      failures = scheduled && delivered ? 0 : current.consecutiveFailures + (givenUp ? 1 : 0);
      await tx
        .update(webhook)
        .set({
          consecutiveFailures: failures,
          ...(sameReceiver && { slow: result.durationMs >= this.slowMs }),
          ...(scheduled && sameReceiver && { heldUntil, limitedSince: limited ? limitedSince : null }),
          updatedAt: keepUpdatedAt,
        })
        .where(eq(webhook.id, hook.id));
      await tx
        .update(webhookDelivery)
        .set({
          statusCode: result.statusCode,
          error: result.error,
          durationMs: result.durationMs,
          attemptedAt,
          nextAttemptAt: spared && !rescoped ? delivery.dueAt : null,
          deliveredAt: delivered ? now : null,
        })
        .where(eq(webhookDelivery.id, delivery.id));
      if (next) {
        await tx
          .insert(webhookDelivery)
          .values({
            webhookId: delivery.webhookId,
            eventId: delivery.eventId,
            eventType: delivery.eventType,
            eventSeq: delivery.eventSeq,
            attempt: delivery.attempt + 1,
            nextAttemptAt: next,
          })
          .onConflictDoNothing();
      }
      if (limited) await this.endLimitIfNothingWaits(tx, hook.id);
    });
    if (givenUp && failures >= WEBHOOK_FAILURE_LIMIT) {
      await this.disable(hook.id, reasonTooManyFailures(WEBHOOK_FAILURE_LIMIT));
    }
  }

  // --- Turning a webhook off --------------------------------------------------------------------------------------------

  /**
   * Turns the webhook off with a reason, gives up what was waiting for it, and emails the owners. Returns false when it
   * was not enabled any more (nothing is done and nobody is emailed twice). A webhook turned off by the server keeps
   * its `disabled_reason` until an owner turns it back on. With `asRead`, only while the same people answer for it: an
   * owner may have taken it over, or changed its address or secret, since the caller read it (#527).
   */
  private async disable(webhookId: string, reason: string, asRead?: WebhookRow): Promise<boolean> {
    const hook = await this.database.transaction(async (tx) => {
      const [row] = await tx
        .update(webhook)
        .set({ enabled: false, disabledReason: reason })
        .where(
          and(
            eq(webhook.id, webhookId),
            eq(webhook.enabled, true),
            asRead && eq(webhook.createdBy, asRead.createdBy),
            asRead && sql`${webhook.urlSetBy} is not distinct from ${asRead.urlSetBy}`,
            asRead && sql`${webhook.secretSetBy} is not distinct from ${asRead.secretSetBy}`,
          ),
        )
        .returning();
      if (!row) return null;
      await this.giveUpWaiting(tx, webhookId);
      return row;
    });
    if (!hook) return false;
    this.logger.warn(`webhook ${hook.id} turned off`);
    await this.tellOwners(hook, reason);
    return true;
  }

  /** One email to each current owner. A mail that fails is logged, without the address, and does not stop the others. */
  private async tellOwners(hook: WebhookRow, reason: string): Promise<void> {
    const [space] = await this.database.db
      .select({ name: workspace.name })
      .from(workspace)
      .where(eq(workspace.id, hook.workspaceId));
    const members = await this.permissions.listMembers(this.database.db, hook.workspaceId);
    for (const member of members) {
      if (member.role !== 'owner' || member.removedAt) continue;
      try {
        await this.mail.sendWebhookDisabledEmail({
          to: member.email,
          workspaceName: space?.name ?? 'your workspace',
          host: hostOf(hook.url),
          reason,
        });
      } catch {
        this.logger.warn(`webhook ${hook.id}: the email that it was turned off was not sent to one owner`);
      }
    }
  }
}
