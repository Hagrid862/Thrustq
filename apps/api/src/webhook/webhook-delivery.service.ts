import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { WebhookDeliveryEvent, WebhookDeliveryOrigin, WebhookEvent } from '@thrustq/shared';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, min, sql } from 'drizzle-orm';
import { z } from 'zod';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Config } from '../config/config.js';
import { Database, type Transaction } from '../database/database.js';
import {
  activityEvent,
  activityEventRef,
  change,
  issue,
  project,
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
import { eventOfKind } from './webhook-events.js';
import { type WebhookEventSource, WebhookPayloads } from './webhook-payload.js';
import { nextAttemptAt, WEBHOOK_FAILURE_LIMIT, WEBHOOK_MAX_ATTEMPTS } from './webhook-schedule.js';
import { decryptWebhookSecret, WEBHOOK_SECRET_KEY } from './webhook-secret.js';
import { type SendRequest, type SendResult, send } from './webhook-sender.js';
import { signatureHeader } from './webhook-signature.js';

// The delivery of webhooks (#443, epic #56, P12, P13). One scheduled job, `webhook.dispatch`, every 10 seconds, on one
// API instance at a time (`singleton`), in three steps that are each safe to run again:
//
//   1. creators: a webhook whose creator is no longer an owner of the workspace is turned off (P12).
//   2. fan-out: the change log is read after each webhook's cursor (`webhook.change_seq`). Every Activity entry written
//      since, whose kind is an event the webhook asked for, in the webhook's team, makes a `webhook_delivery` row for
//      attempt 1, due now. The mutation handlers know nothing about webhooks: the events come from the log after the
//      commit, and sync push is not slowed by them.
//   3. send: the due rows, one webhook at a time per lane (a webhook has one request in flight), several webhooks in
//      parallel. An attempt builds the payload as the creator, signs it with the decrypted secret, and sends it through
//      the SSRF guard. A failure writes the next attempt as a new row, due by the retry schedule (8 attempts over about
//      24 hours); an event that fails all of them is given up, and 20 events in a row given up turn the webhook off.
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
  // The budget (5 seconds) and one more request (10), with room.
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
/** Webhooks that send at the same time. */
export const WEBHOOK_LANES = 8;
/**
 * A run starts no new attempt after this long (real time). Shorter than the 10 seconds between two runs, so that runs do
 * not pile up in the queue (a `singleton` queue holds any number of waiting jobs), and a run ends within a request's
 * timeout of it.
 */
export const WEBHOOK_RUN_BUDGET_MS = 5_000;
/** Attempts of one webhook in one visit of a lane. A webhook with more due goes to the back of the line, so a backlog can't hold every lane. */
export const WEBHOOK_ATTEMPTS_PER_VISIT = 5;
/** How long an attempt that was started owns its row. A crashed run's row is picked up again after it. */
export const WEBHOOK_LEASE_SECONDS = 120;

export const REASON_CREATOR_NOT_OWNER = 'The person who made this webhook is no longer an owner of the workspace.';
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
  /** Attempts made. */
  readonly attempted: number;
}

interface DueDelivery {
  readonly id: string;
  readonly webhookId: string;
  readonly eventId: string;
  readonly eventType: WebhookDeliveryEvent;
  readonly origin: WebhookDeliveryOrigin;
  readonly attempt: number;
}

/**
 * The delivery's bookkeeping (the cursor, the failure count) is not a change of the webhook: `updated_at` is when an
 * owner, or a server turning it off, last changed it, so it must not move on every run.
 */
const keepUpdatedAt = sql`${webhook.updatedAt}`;

const hostOf = (url: string) => URL.parse(url)?.hostname ?? 'the receiver';

@Injectable()
export class WebhookDelivery implements OnModuleInit {
  private readonly logger = new Logger(WebhookDelivery.name);
  /** Change rows read per step. A test lowers it to cross the edge of a step. */
  changeBatch = WEBHOOK_CHANGE_BATCH;

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly payloads: WebhookPayloads,
    private readonly mail: MailService,
    private readonly jobs: Jobs,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(WEBHOOK_SECRET_KEY) private readonly key: Buffer,
    @Inject(WEBHOOK_SENDER) private readonly sender: WebhookSender,
  ) {}

  onModuleInit() {
    this.jobs.register(webhookDispatchJob, async (_payload, { signal }) => void (await this.run(signal)), {
      cron: WEBHOOK_DISPATCH_CRON,
      timeZone: 'UTC',
    });
  }

  /** One run of the job. Idempotent: a second run right after finds nothing to do. */
  async run(signal?: AbortSignal): Promise<DispatchResult> {
    const deadline = performance.now() + WEBHOOK_RUN_BUDGET_MS;
    const creatorsDisabled = await this.disableWebhooksOfNonOwners();
    const queued = await this.fanOut(signal);
    const attempted = await this.sendDue(signal, deadline);
    return { creatorsDisabled, queued, attempted };
  }

  // --- 1. Creators ------------------------------------------------------------------------------------------------------

  /**
   * P12: "if the creator stops being an owner or a member, the webhook is disabled". Read as: the webhook acts with an
   * owner's visibility, so when the creator is not a current **owner** of the workspace (removed, left, or made a
   * member), it is turned off. Done by the job rather than on every membership change, so that one place covers every
   * way of losing the role (a demotion, a removal, a workspace the person left) and no membership code knows webhooks.
   */
  private async disableWebhooksOfNonOwners(): Promise<number> {
    const enabled = await this.database.db
      .select({ id: webhook.id, workspaceId: webhook.workspaceId, createdBy: webhook.createdBy })
      .from(webhook)
      .where(eq(webhook.enabled, true));
    let disabled = 0;
    for (const hook of enabled) {
      if (await this.isOwner(hook)) continue;
      if (await this.disable(hook.id, REASON_CREATOR_NOT_OWNER, hook.createdBy)) disabled++;
    }
    return disabled;
  }

  private async isOwner(hook: { workspaceId: string; createdBy: string }): Promise<boolean> {
    const membership = await this.permissions.findMembership(this.database.db, {
      userId: hook.createdBy,
      workspaceId: hook.workspaceId,
    });
    return membership?.role === 'owner';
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
      for (let step = 0; step < WEBHOOK_FAN_OUT_STEPS && !signal?.aborted; step++) {
        const result = await this.fanOutStep(id);
        queued += result.queued;
        if (!result.more) break;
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
   * in the same transaction (`change.created_at = activity_event.created_at`, both `now()` of that transaction): the
   * move of an issue writes its old entries again for the clients that see its new project, and those must not be sent
   * again as events.
   */
  private async fanOutStep(webhookId: string): Promise<{ queued: number; more: boolean }> {
    return this.database.transaction(async (tx) => {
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
        .selectDistinct({
          eventId: activityEvent.id,
          kind: activityEvent.kind,
          teamId: project.teamId,
        })
        .from(change)
        .innerJoin(activityEvent, eq(activityEvent.id, change.entityId))
        .innerJoin(issue, eq(issue.id, activityEvent.issueId))
        .innerJoin(project, eq(project.id, issue.projectId))
        .where(
          and(
            eq(change.workspaceId, hook.workspaceId),
            eq(change.entity, 'activity_event'),
            eq(change.op, 'upsert'),
            gt(change.seq, from),
            lte(change.seq, to),
            sql`${change.createdAt} = ${activityEvent.createdAt}`,
          ),
        );
      const wanted = rows.flatMap((row) => {
        const type = eventOfKind(row.kind);
        return type && hook.events.includes(type) ? [{ ...row, type }] : [];
      });
      const inScope = hook.teamId ? await this.inTeamScope(tx, hook.teamId, wanted) : wanted;
      if (inScope.length > 0) {
        const now = this.clock.now();
        await tx
          .insert(webhookDelivery)
          .values(
            inScope.map((row) => ({
              webhookId: hook.id,
              eventId: row.eventId,
              eventType: row.type,
              attempt: 1,
              nextAttemptAt: now,
            })),
          )
          .onConflictDoNothing();
      }
      await tx.update(webhook).set({ changeSeq: to, updatedAt: keepUpdatedAt }).where(eq(webhook.id, hook.id));
      return { queued: inScope.length, more: to < last };
    });
  }

  /**
   * The events of a team's webhook: an event about an issue that is now in the team, and a move whose old project was in
   * the team (so the receiver learns an issue left). Nothing about any other team.
   */
  private async inTeamScope<T extends { eventId: string; type: WebhookEvent; teamId: string }>(
    tx: Transaction,
    teamId: string,
    rows: readonly T[],
  ): Promise<T[]> {
    const movedFromTeam = new Set<string>();
    const moves = rows.filter((row) => row.type === 'issue.moved' && row.teamId !== teamId);
    if (moves.length > 0) {
      const from = await tx
        .select({ eventId: activityEventRef.activityEventId })
        .from(activityEventRef)
        .innerJoin(project, eq(project.id, activityEventRef.projectId))
        .where(
          and(
            inArray(
              activityEventRef.activityEventId,
              moves.map((row) => row.eventId),
            ),
            eq(activityEventRef.side, 'from'),
            eq(project.teamId, teamId),
          ),
        );
      for (const row of from) movedFromTeam.add(row.eventId);
    }
    return rows.filter((row) => row.teamId === teamId || movedFromTeam.has(row.eventId));
  }

  // --- 3. Send ----------------------------------------------------------------------------------------------------------

  private async sendDue(signal: AbortSignal | undefined, deadline: number): Promise<number> {
    const now = this.clock.now();
    const oldest = min(webhookDelivery.nextAttemptAt);
    // The webhook that has waited longest first, so a few busy ones don't keep the rest waiting.
    const due = await this.database.db
      .select({ webhookId: webhookDelivery.webhookId })
      .from(webhookDelivery)
      .where(
        and(
          isNotNull(webhookDelivery.nextAttemptAt),
          lte(webhookDelivery.nextAttemptAt, now),
          isNull(webhookDelivery.deliveredAt),
        ),
      )
      .groupBy(webhookDelivery.webhookId)
      .orderBy(asc(oldest), asc(webhookDelivery.webhookId));
    const queue = due.map((row) => row.webhookId);
    let attempted = 0;
    // A lane takes a webhook off the line, sends a few of its due rows one after the other, and puts it at the back if
    // it has more: one request in flight per webhook (nobody else has it while a lane does), the webhooks in parallel.
    const lane = async () => {
      for (let webhookId = queue.shift(); webhookId; webhookId = queue.shift()) {
        let more = true;
        for (let sent = 0; sent < WEBHOOK_ATTEMPTS_PER_VISIT; sent++) {
          if (signal?.aborted || performance.now() > deadline) return;
          const claimed = await this.claim(webhookId);
          if (!claimed) {
            more = false;
            break;
          }
          attempted++;
          try {
            await this.attempt(claimed);
          } catch (error) {
            // The row keeps its lease and is tried again after it. Only the kind of error is logged: its message is
            // Node's or the database's, and could name an address.
            this.logger.error(
              `webhook ${webhookId}: attempt failed to run: ${error instanceof Error ? error.constructor.name : 'error'}`,
            );
            captureError(error, { source: 'webhook' });
          }
        }
        if (more) queue.push(webhookId);
      }
    };
    await Promise.all(Array.from({ length: Math.min(WEBHOOK_LANES, queue.length) }, lane));
    return attempted;
  }

  /**
   * The oldest due row of the webhook, leased: its `next_attempt_at` moves `WEBHOOK_LEASE_SECONDS` ahead, so nothing else
   * takes it while the request is made, and a run that dies leaves it to be picked up again. No lock is held while the
   * request is made.
   */
  private async claim(webhookId: string): Promise<DueDelivery | null> {
    const now = this.clock.now();
    return this.database.transaction(async (tx) => {
      const [row] = await tx
        .select({
          id: webhookDelivery.id,
          webhookId: webhookDelivery.webhookId,
          eventId: webhookDelivery.eventId,
          eventType: webhookDelivery.eventType,
          origin: webhookDelivery.origin,
          attempt: webhookDelivery.attempt,
        })
        .from(webhookDelivery)
        .where(
          and(
            eq(webhookDelivery.webhookId, webhookId),
            isNotNull(webhookDelivery.nextAttemptAt),
            lte(webhookDelivery.nextAttemptAt, now),
            isNull(webhookDelivery.deliveredAt),
          ),
        )
        .orderBy(asc(webhookDelivery.nextAttemptAt), asc(webhookDelivery.id))
        .limit(1)
        .for('update', { skipLocked: true });
      if (!row) return null;
      await tx
        .update(webhookDelivery)
        .set({ nextAttemptAt: new Date(now.getTime() + WEBHOOK_LEASE_SECONDS * 1000) })
        .where(eq(webhookDelivery.id, row.id));
      return row;
    });
  }

  /** One attempt of one delivery: the checks, the payload as the creator, the signature, the request, the record. */
  private async attempt(delivery: DueDelivery): Promise<void> {
    const [hook] = await this.database.db.select().from(webhook).where(eq(webhook.id, delivery.webhookId));
    // Turned off, or deleted (the row went with it): nothing is sent.
    if (!hook?.enabled) return void (await this.close(delivery.id, 'skipped:webhook_disabled'));
    if (!(await this.isOwner(hook))) {
      await this.disable(hook.id, REASON_CREATOR_NOT_OWNER, hook.createdBy);
      return;
    }
    const secret = decryptWebhookSecret(this.key, hook.id, hook.secretEncrypted);
    if (secret === null) {
      await this.disable(hook.id, REASON_SECRET_UNREADABLE);
      return;
    }
    const payload = await this.payloadOf(hook, delivery);
    if ('skipped' in payload) return void (await this.close(delivery.id, `skipped:${payload.skipped}`));

    const body = JSON.stringify(payload);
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
  }

  /**
   * What is sent for this attempt. An event is read from the change log and built as the creator sees it now. The
   * `ping` of "Send test event" is about no issue: it carries only the id of the webhook, so there is nothing to hide.
   */
  private async payloadOf(
    hook: WebhookRow,
    delivery: DueDelivery,
  ): Promise<
    | {
        id: string;
        type: WebhookDeliveryEvent;
        created_at: string;
        workspace_id: string;
        data: Record<string, unknown>;
      }
    | { skipped: 'gone' | 'not_visible' }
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
    const source = await this.eventOf(delivery.eventId, delivery.eventType);
    if (!source) return { skipped: 'gone' };
    const built = await this.payloads.build(hook.createdBy, hook.workspaceId, source);
    return 'skipped' in built ? built : built.payload;
  }

  private async eventOf(eventId: string, type: WebhookEvent): Promise<WebhookEventSource | null> {
    const [row] = await this.database.db
      .select({
        id: activityEvent.id,
        kind: activityEvent.kind,
        issueId: activityEvent.issueId,
        commentId: activityEvent.commentId,
        data: activityEvent.data,
        createdAt: activityEvent.createdAt,
      })
      .from(activityEvent)
      .where(eq(activityEvent.id, eventId));
    return row ? { ...row, type } : null;
  }

  /** The row has no further attempt: it was not sent, for a reason that is not a failure of the receiver. */
  private async close(deliveryId: string, reason: string): Promise<void> {
    await this.database.db
      .update(webhookDelivery)
      .set({ nextAttemptAt: null, error: reason })
      .where(eq(webhookDelivery.id, deliveryId));
  }

  /** Writes what the attempt did, and what follows: delivered, the next attempt, or given up. */
  private async record(hook: WebhookRow, delivery: DueDelivery, result: SendResult, attemptedAt: Date): Promise<void> {
    const now = this.clock.now();
    const delivered = result.error === null;
    // A redelivery and a test event are one attempt each: no retry, and no count toward the events given up in a row.
    const scheduled = delivery.origin === 'schedule';
    const next = delivered || !scheduled ? null : nextAttemptAt(delivery.attempt, now);
    const givenUp = scheduled && !delivered && next === null && delivery.attempt >= WEBHOOK_MAX_ATTEMPTS;
    let failures = hook.consecutiveFailures;
    await this.database.transaction(async (tx) => {
      await tx
        .update(webhookDelivery)
        .set({
          statusCode: result.statusCode,
          error: result.error,
          durationMs: result.durationMs,
          attemptedAt,
          nextAttemptAt: null,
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
            attempt: delivery.attempt + 1,
            nextAttemptAt: next,
          })
          .onConflictDoNothing();
      }
      if (scheduled && delivered && hook.consecutiveFailures > 0) {
        await tx
          .update(webhook)
          .set({ consecutiveFailures: 0, updatedAt: keepUpdatedAt })
          .where(eq(webhook.id, hook.id));
        failures = 0;
      } else if (givenUp) {
        const [updated] = await tx
          .update(webhook)
          .set({ consecutiveFailures: sql`${webhook.consecutiveFailures} + 1`, updatedAt: keepUpdatedAt })
          .where(eq(webhook.id, hook.id))
          .returning({ consecutiveFailures: webhook.consecutiveFailures });
        failures = updated?.consecutiveFailures ?? failures + 1;
      }
    });
    if (givenUp && failures >= WEBHOOK_FAILURE_LIMIT) {
      await this.disable(hook.id, reasonTooManyFailures(WEBHOOK_FAILURE_LIMIT));
    }
  }

  // --- Turning a webhook off --------------------------------------------------------------------------------------------

  /**
   * Turns the webhook off with a reason, gives up what was waiting for it, and emails the owners. Returns false when it
   * was not enabled any more (nothing is done and nobody is emailed twice). A webhook turned off by the server keeps
   * its `disabled_reason` until an owner turns it back on. With `creator`, only while that person is still its creator:
   * an owner may have taken it over since the caller read it (#527).
   */
  private async disable(webhookId: string, reason: string, creator?: string): Promise<boolean> {
    const hook = await this.database.transaction(async (tx) => {
      const [row] = await tx
        .update(webhook)
        .set({ enabled: false, disabledReason: reason })
        .where(
          and(
            eq(webhook.id, webhookId),
            eq(webhook.enabled, true),
            creator ? eq(webhook.createdBy, creator) : undefined,
          ),
        )
        .returning();
      if (!row) return null;
      await tx
        .update(webhookDelivery)
        .set({ nextAttemptAt: null, error: sql`coalesce(${webhookDelivery.error}, 'skipped:webhook_disabled')` })
        .where(
          and(
            eq(webhookDelivery.webhookId, webhookId),
            isNotNull(webhookDelivery.nextAttemptAt),
            isNull(webhookDelivery.deliveredAt),
          ),
        );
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
