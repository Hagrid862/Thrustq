import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { stillValid } from '../auth/session.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Config } from '../config/config.js';
import { Database, isAnyUuid } from '../database/database.js';
import {
  document,
  initiative,
  issue,
  notification,
  pageNotification,
  project,
  pushSubscription,
  session,
  user,
  workspace,
} from '../database/schema.js';
import { inAppNow } from '../issue-api/notification-reader.service.js';
import { defineJob } from '../jobs/job.js';
import { Jobs } from '../jobs/jobs.js';
import { describeChange, notificationPath } from '../notification-digest/notification-digest.js';
import { inAnotherWorkspace, pageVisibleTo, projectVisibleTo } from '../permission/visibility.js';
import { systemResolver } from '../webhook/ssrf-guard.js';
import { type SendRequest, type SendResult, send } from '../webhook/webhook-sender.js';
import { VAPID_KEYS } from './push-keys.js';
import { encryptPushMessage, type VapidKeys, vapidAuthorization } from './web-push.js';

/** pg-boss's shortest interval: a push is at most about a minute behind. */
export const PUSH_CRON = '* * * * *';
/** A notification older than this is never pushed: an outage, or a switch turned on, brings no backlog. */
export const PUSH_MAX_AGE_MINUTES = 10;
/** Notifications one run takes. The rest are the next run's. */
export const PUSH_MAX_PER_RUN = 500;
/** More than this many at once for one person in one workspace become one message with their number. */
export const PUSH_MAX_MESSAGES = 3;
/** How long a push service keeps a message for a browser that is not running. */
const TIME_TO_LIVE_SECONDS = 12 * 60 * 60;
const CONCURRENCY = 10;
/** A push service that does not answer holds a sender no longer than this. */
const SEND_TIMEOUT_MS = 5000;
/** No send starts later than this into a run, so that the run ends before its job times out. */
const SEND_BUDGET_MS = 45_000;
const TITLE_MAX = 200;

export const pushJob = defineJob({
  name: 'notification.push',
  payload: z.strictObject({}),
  // The next run is a minute away, and a notification is tried once.
  retry: { limit: 0, delaySeconds: 60, backoff: false },
  timeoutSeconds: 55,
  concurrency: 'singleton',
});

/** How a message leaves. Tests replace it with a recorder. */
export const PUSH_SEND = Symbol('PushSend');
export type PushSend = (request: SendRequest) => Promise<SendResult>;

/** The webhooks' sender and guard: the endpoint came from a browser, so it is trusted no more than a webhook's. */
export function createPushSender(config: Config): PushSend {
  const production = config.NODE_ENV === 'production';
  return (request) =>
    send(request, { resolve: systemResolver, production, allowLoopback: !production, timeoutMs: SEND_TIMEOUT_MS });
}

/**
 * One of each person's in turn, so that somebody with many browsers that don't answer holds up nobody else. Each
 * person's own keep their order.
 */
function inTurns<T>(items: readonly T[], personOf: (item: T) => string): T[] {
  const turns = new Map<string, number>();
  return items
    .map((item) => {
      const turn = turns.get(personOf(item)) ?? 0;
      turns.set(personOf(item), turn + 1);
      return { item, turn };
    })
    .sort((a, b) => a.turn - b.turn)
    .map(({ item }) => item);
}

/** What the service worker shows (`apps/web/lib/offline/worker.ts`). */
export interface PushPayload {
  readonly title: string;
  readonly body: string;
  /** A path of the web app. */
  readonly url: string;
  /** A newer message with the same tag replaces the older one. */
  readonly tag: string;
}

/**
 * Web push of new notifications (#704). Every run claims the ones made in the last `PUSH_MAX_AGE_MINUTES` for people
 * who have it on (`pushed_at`), then sends those that are still unread, not snoozed, about an issue the person sees
 * now, of a type whose in-app switch is on. Claim first, then send: a notification is pushed at most once. Those a run
 * had no time to try are given back to the next one. Without VAPID keys nothing is claimed or sent.
 */
@Injectable()
export class PushDelivery implements OnModuleInit {
  private readonly logger = new Logger(PushDelivery.name);

  constructor(
    private readonly jobs: Jobs,
    private readonly database: Database,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(VAPID_KEYS) private readonly keys: VapidKeys | null,
    @Inject(PUSH_SEND) private readonly send: PushSend,
  ) {}

  onModuleInit() {
    this.jobs.register(pushJob, async (_payload, { signal }) => void (await this.run(undefined, signal)), {
      cron: PUSH_CRON,
      timeZone: 'UTC',
    });
  }

  /** One run, as of `asOf`. Returns how many messages the push services took. */
  async run(asOf: Date = this.clock.now(), signal?: AbortSignal): Promise<number> {
    const keys = this.keys;
    if (!keys) return 0;
    const started = performance.now();
    const over = () => signal?.aborted || performance.now() - started >= SEND_BUDGET_MS;
    const ids = await this.claim(asOf);
    if (ids.length === 0) return 0;
    const messages = await this.messages(ids);
    if (messages.length === 0) return 0;
    const subscriptions = await this.database.db
      .select({
        id: pushSubscription.id,
        userId: pushSubscription.userId,
        endpoint: pushSubscription.endpoint,
        p256dh: pushSubscription.p256dh,
        auth: pushSubscription.auth,
      })
      .from(pushSubscription)
      // Not one of a session that has ended: signing out, there or everywhere, stops the pushes.
      .innerJoin(session, eq(session.id, pushSubscription.sessionId))
      .where(and(inArray(pushSubscription.userId, [...new Set(messages.map((m) => m.userId))]), stillValid()));

    const queue = inTurns(
      messages.flatMap((message) =>
        subscriptions.filter((s) => s.userId === message.userId).map((to) => ({ to, message })),
      ),
      (entry) => entry.message.userId,
    );
    const untried = new Set(queue.map((entry) => entry.message));
    const gone = new Set<string>();
    // Browsers not to be tried again in this run: gone, or their push service did not answer.
    const skipped = new Set<string>();
    let sent = 0;
    let failed = 0;
    const worker = async () => {
      for (let next = queue.shift(); next && !over(); next = queue.shift()) {
        const { to, message } = next;
        untried.delete(message);
        if (skipped.has(to.id)) continue;
        try {
          const result = await this.send({
            url: to.endpoint,
            body: encryptPushMessage(Buffer.from(JSON.stringify(message.payload)), to),
            headers: {
              Authorization: vapidAuthorization(keys, to.endpoint, asOf),
              'Content-Encoding': 'aes128gcm',
              TTL: String(TIME_TO_LIVE_SECONDS),
              Urgency: 'normal',
            },
            contentType: 'application/octet-stream',
            userAgent: 'Thrustq-Push/1',
          });
          if (result.error === null) sent += 1;
          else failed += 1;
          // The push service says the browser is no longer subscribed.
          if (result.statusCode === 404 || result.statusCode === 410) gone.add(to.id);
          if (gone.has(to.id) || result.statusCode === null) skipped.add(to.id);
        } catch {
          failed += 1;
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    const waiting = [...untried].flatMap((message) => message.ids);
    if (waiting.length > 0) {
      await this.database.db.update(notification).set({ pushedAt: null }).where(isAnyUuid(notification.id, waiting));
      await this.database.db
        .update(pageNotification)
        .set({ pushedAt: null })
        .where(isAnyUuid(pageNotification.id, waiting));
      this.logger.warn({ event: 'web_push_deferred', notifications: waiting.length });
    }
    if (gone.size > 0) {
      await this.database.db.delete(pushSubscription).where(isAnyUuid(pushSubscription.id, [...gone]));
    }
    // Counts only: an endpoint is a capability, and a payload holds titles.
    if (failed > 0) this.logger.warn({ event: 'web_push_failed', failed, removed: gone.size });
    return sent;
  }

  /** Marks the new notifications of people with push on, so no other run takes them, and returns their ids. */
  private async claim(asOf: Date): Promise<string[]> {
    const issues = await this.claimFrom(notification, asOf, PUSH_MAX_PER_RUN);
    // Documents and initiatives (#810) take what is left of the run.
    const pages = await this.claimFrom(pageNotification, asOf, PUSH_MAX_PER_RUN - issues.length);
    return [...issues, ...pages];
  }

  private async claimFrom(
    table: typeof notification | typeof pageNotification,
    asOf: Date,
    limit: number,
  ): Promise<string[]> {
    if (limit <= 0) return [];
    const since = new Date(asOf.getTime() - PUSH_MAX_AGE_MINUTES * 60_000).toISOString();
    const result = await this.database.db.execute<{ id: string }>(sql`
      update ${table} set pushed_at = ${asOf.toISOString()}::timestamptz
      where id in (
        select n.id from ${table} as n
        where n.pushed_at is null and n.created_at > ${since}::timestamptz
          and exists (
            select 1 from ${pushSubscription} as s
            join ${session} on ${session.id} = s.session_id
            where s.user_id = n.user_id and s.created_at <= n.created_at and ${stillValid()})
        order by n.created_at limit ${limit}
        for update of n skip locked)
      returning id`);
    return result.rows.map((row) => row.id);
  }

  /** The claimed notifications about initiatives and documents that are still to be said (#810). */
  private async pageRows(ids: readonly string[]) {
    const rows = await this.database.db
      .select({
        id: pageNotification.id,
        userId: pageNotification.userId,
        workspaceId: pageNotification.workspaceId,
        type: pageNotification.type,
        data: pageNotification.data,
        commentId: pageNotification.commentId,
        actorName: user.name,
        documentId: pageNotification.documentId,
        initiativeId: pageNotification.initiativeId,
        documentTitle: document.title,
        initiativeName: initiative.name,
        slug: workspace.slug,
        workspaceName: workspace.name,
        several: inAnotherWorkspace(pageNotification.userId, pageNotification.workspaceId),
      })
      .from(pageNotification)
      .leftJoin(document, eq(document.id, pageNotification.documentId))
      .leftJoin(initiative, eq(initiative.id, pageNotification.initiativeId))
      .innerJoin(workspace, eq(workspace.id, pageNotification.workspaceId))
      .innerJoin(user, eq(user.id, pageNotification.actorId))
      .where(
        and(
          isAnyUuid(pageNotification.id, ids),
          isNull(pageNotification.readAt),
          isNull(pageNotification.snoozedUntil),
          pageVisibleTo(sql`${pageNotification.userId}`, sql`${pageNotification.workspaceId}`, {
            initiativeId: pageNotification.initiativeId,
            documentId: pageNotification.documentId,
          }),
          inAppNow(pageNotification),
        ),
      )
      .orderBy(asc(pageNotification.createdAt), asc(pageNotification.id));
    return rows.map(({ documentTitle, initiativeName, ...row }) => ({
      ...row,
      key: row.documentId ? 'Document' : 'Initiative',
      title: documentTitle ?? initiativeName ?? '',
    }));
  }

  /** What to say about the claimed rows: one message each, or one for all of a person's many in a workspace. */
  private async messages(ids: readonly string[]): Promise<{ userId: string; ids: string[]; payload: PushPayload }[]> {
    const rows = await this.database.db
      .select({
        id: notification.id,
        userId: notification.userId,
        workspaceId: notification.workspaceId,
        type: notification.type,
        data: notification.data,
        commentId: notification.commentId,
        actorName: user.name,
        title: issue.title,
        number: issue.number,
        prefix: project.prefix,
        slug: workspace.slug,
        workspaceName: workspace.name,
        // Someone in several workspaces (#716) is told which one.
        several: inAnotherWorkspace(notification.userId, notification.workspaceId),
      })
      .from(notification)
      .innerJoin(issue, eq(issue.id, notification.issueId))
      .innerJoin(project, eq(project.id, issue.projectId))
      .innerJoin(workspace, eq(workspace.id, notification.workspaceId))
      .innerJoin(user, eq(user.id, notification.actorId))
      .where(
        and(
          isAnyUuid(notification.id, ids),
          isNull(notification.readAt),
          isNull(notification.snoozedUntil),
          isNull(issue.deletedAt),
          projectVisibleTo(sql`${notification.userId}`, project.id),
          inAppNow(),
        ),
      )
      .orderBy(asc(notification.createdAt), asc(notification.id));
    const items = [
      ...rows.map((row) => ({ ...row, key: `${row.prefix}-${row.number}`, documentId: null, initiativeId: null })),
      ...(await this.pageRows(ids)),
    ];

    const groups = new Map<string, typeof items>();
    for (const row of items) {
      const key = `${row.userId}:${row.workspaceId}`;
      const group = groups.get(key);
      if (group) group.push(row);
      else groups.set(key, [row]);
    }
    return [...groups.values()].flatMap((group) => {
      const [first] = group;
      if (!first) return [];
      const slug = encodeURIComponent(first.slug);
      if (group.length > PUSH_MAX_MESSAGES) {
        const payload = {
          title: `${group.length} new notifications`,
          body: first.workspaceName,
          url: `/${slug}/inbox`,
          tag: `thrustq-${first.workspaceId}`,
        };
        return [{ userId: first.userId, ids: group.map((row) => row.id), payload }];
      }
      return group.map((row) => {
        const path = notificationPath({
          issueKey: row.key,
          commentId: row.commentId,
          initiativeId: row.initiativeId,
          documentId: row.documentId,
        });
        const change = describeChange({ type: row.type, data: row.data, actor_name: row.actorName });
        const payload = {
          title: `${row.key} ${row.title}`.slice(0, TITLE_MAX),
          body: row.several ? `${row.workspaceName}: ${change}` : change,
          url: `/${slug}/${path}`,
          tag: `thrustq-${row.id}`,
        };
        return { userId: row.userId, ids: [row.id], payload };
      });
    });
  }
}
