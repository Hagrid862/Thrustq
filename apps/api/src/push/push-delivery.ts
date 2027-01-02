import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { stillValid } from '../auth/session.service.js';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Config } from '../config/config.js';
import { Database, isAnyUuid } from '../database/database.js';
import {
  apiToken,
  document,
  initiative,
  issue,
  notification,
  pageNotification,
  project,
  pushDevice,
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
import { NATIVE_PUSH, type NativeMessage, type NativePush } from './native-push.js';
import { tokenValid } from './push-devices.js';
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

/** One message to one person, about one workspace. */
interface Message {
  userId: string;
  workspaceId: string;
  ids: string[];
  payload: PushPayload;
  /** The screen of the mobile app a tap goes to, or null when it has none for what this is about. */
  appPath: string | null;
}

/** What one send came to, whatever it was sent to. */
interface Attempt {
  sent: boolean;
  /** The address or token is of nobody any more. */
  gone: boolean;
  /** Not to be tried again in this run: gone, or the service did not answer. */
  skip: boolean;
  /** What a push service of devices said about a refusal. */
  reason?: string;
}

/** A browser or a device, and one message for it. */
interface Delivery {
  userId: string;
  message: Message;
  /** The row of the browser or device. */
  target: string;
  attempt: () => Promise<Attempt>;
  forget: Set<string>;
}

/** What the mobile app shows, from what the web app would. */
function nativeMessage({ workspaceId, payload, appPath }: Message): NativeMessage {
  const data = appPath ? { workspace_id: workspaceId, path: appPath } : { workspace_id: workspaceId };
  return { title: payload.title, body: payload.body, tag: payload.tag, data };
}

/**
 * Push of new notifications: web push to browsers (#704) and to the devices of the mobile app. Every run claims the
 * ones made in the last `PUSH_MAX_AGE_MINUTES` for people who have it on (`pushed_at`), then sends those that are still
 * unread, not snoozed, about an issue the person sees now, of a type whose in-app switch is on. Claim first, then send:
 * a notification is pushed at most once. Those a run had no time to try are given back to the next one. A device hears
 * only about the workspace of its API token. Without VAPID keys and device push keys nothing is claimed or sent.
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
    @Inject(NATIVE_PUSH) private readonly native: NativePush,
  ) {}

  onModuleInit() {
    this.jobs.register(pushJob, async (_payload, { signal }) => void (await this.run(undefined, signal)), {
      cron: PUSH_CRON,
      timeZone: 'UTC',
    });
  }

  /** One run, as of `asOf`. Returns how many messages the push services took. */
  async run(asOf: Date = this.clock.now(), signal?: AbortSignal): Promise<number> {
    if (!this.keys && this.native.platforms.length === 0) return 0;
    const started = performance.now();
    const over = () => signal?.aborted || performance.now() - started >= SEND_BUDGET_MS;
    const ids = await this.claim(asOf);
    if (ids.length === 0) return 0;
    const messages = await this.messages(ids);
    if (messages.length === 0) return 0;
    const userIds = [...new Set(messages.map((m) => m.userId))];
    const goneBrowsers = new Set<string>();
    const goneDevices = new Set<string>();
    const sender = this.native.open();
    try {
      const deliveries: Delivery[] = [
        ...(await this.toBrowsers(messages, userIds, asOf, goneBrowsers)),
        ...(await this.toDevices(messages, userIds, asOf, sender, goneDevices)),
      ];
      const queue = inTurns(deliveries, (delivery) => delivery.userId);
      const untried = new Set(queue.map((delivery) => delivery.message));
      // Not to be tried again in this run: gone, or their push service did not answer.
      const skipped = new Set<string>();
      const reasons = new Set<string>();
      let sent = 0;
      let failed = 0;
      const worker = async () => {
        for (let next = queue.shift(); next && !over(); next = queue.shift()) {
          untried.delete(next.message);
          if (skipped.has(next.target)) continue;
          try {
            const result = await next.attempt();
            if (result.sent) sent += 1;
            else failed += 1;
            if (result.gone) next.forget.add(next.target);
            if (result.skip) skipped.add(next.target);
            if (result.reason) reasons.add(result.reason);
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
        this.logger.warn({ event: 'push_deferred', notifications: waiting.length });
      }
      if (goneBrowsers.size > 0) {
        await this.database.db.delete(pushSubscription).where(isAnyUuid(pushSubscription.id, [...goneBrowsers]));
      }
      if (goneDevices.size > 0) {
        await this.database.db.delete(pushDevice).where(isAnyUuid(pushDevice.id, [...goneDevices]));
      }
      // Counts and the services' own words: an endpoint or device token is a capability, and a payload holds titles.
      if (failed > 0) {
        this.logger.warn({
          event: 'push_failed',
          failed,
          removed: goneBrowsers.size + goneDevices.size,
          ...(reasons.size > 0 && { reasons: [...reasons].sort() }),
        });
      }
      return sent;
    } finally {
      sender.close();
    }
  }

  /** Each message for each browser of its person. */
  private async toBrowsers(
    messages: readonly Message[],
    userIds: string[],
    asOf: Date,
    forget: Set<string>,
  ): Promise<Delivery[]> {
    const keys = this.keys;
    if (!keys) return [];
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
      .where(and(inArray(pushSubscription.userId, userIds), stillValid()));

    return messages.flatMap((message) =>
      subscriptions
        .filter((to) => to.userId === message.userId)
        .map((to) => ({
          userId: message.userId,
          message,
          target: to.id,
          forget,
          attempt: async () => {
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
            // The push service says the browser is no longer subscribed.
            const gone = result.statusCode === 404 || result.statusCode === 410;
            return { sent: result.error === null, gone, skip: gone || result.statusCode === null };
          },
        })),
    );
  }

  /** Each message for each device its person signed in on in that workspace. */
  private async toDevices(
    messages: readonly Message[],
    userIds: string[],
    asOf: Date,
    sender: ReturnType<NativePush['open']>,
    forget: Set<string>,
  ): Promise<Delivery[]> {
    if (this.native.platforms.length === 0) return [];
    const devices = await this.database.db
      .select({
        id: pushDevice.id,
        userId: pushDevice.userId,
        workspaceId: apiToken.workspaceId,
        platform: pushDevice.platform,
        token: pushDevice.token,
        apnsEnvironment: pushDevice.apnsEnvironment,
      })
      .from(pushDevice)
      // Not one of a token that has ended: signing out revokes it, and that stops the pushes.
      .innerJoin(apiToken, eq(apiToken.id, pushDevice.apiTokenId))
      .where(
        and(
          inArray(pushDevice.userId, userIds),
          inArray(pushDevice.platform, [...this.native.platforms]),
          tokenValid(),
        ),
      );

    return messages.flatMap((message) =>
      devices
        .filter((to) => to.userId === message.userId && to.workspaceId === message.workspaceId)
        .map((to) => ({
          userId: message.userId,
          message,
          target: to.id,
          forget,
          attempt: async () => {
            const { outcome, reason } = await sender.send(to, nativeMessage(message), asOf);
            const gone = outcome === 'gone';
            return { sent: outcome === 'sent', gone, skip: gone || outcome === 'unreachable', reason };
          },
        })),
    );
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
          and (${this.somewhereToPush()})
        order by n.created_at limit ${limit}
        for update of n skip locked)
      returning id`);
    return result.rows.map((row) => row.id);
  }

  /**
   * Whether the person of the notification `n` had push on when it was made: a browser, or a device signed in to its
   * workspace, of a kind the server can push to.
   */
  private somewhereToPush(): SQL {
    const browser = sql`exists (
      select 1 from ${pushSubscription} as s
      join ${session} on ${session.id} = s.session_id
      where s.user_id = n.user_id and s.created_at <= n.created_at and ${stillValid()})`;
    const { platforms } = this.native;
    if (platforms.length === 0) return browser;
    const device = sql`exists (
      select 1 from ${pushDevice} as d
      join ${apiToken} on ${apiToken.id} = d.api_token_id
      where d.user_id = n.user_id and ${apiToken.workspaceId} = n.workspace_id and d.created_at <= n.created_at
        and d.platform in ${[...platforms]} and ${tokenValid()})`;
    return this.keys ? sql`${browser} or ${device}` : device;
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
  private async messages(ids: readonly string[]): Promise<Message[]> {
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
        const ids = group.map((row) => row.id);
        return [{ userId: first.userId, workspaceId: first.workspaceId, ids, payload, appPath: '/inbox' }];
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
        // The app has no screen for a document or an initiative.
        const appPath = row.documentId || row.initiativeId ? null : `/issues/${row.key}`;
        return { userId: row.userId, workspaceId: row.workspaceId, ids: [row.id], payload, appPath };
      });
    });
  }
}
