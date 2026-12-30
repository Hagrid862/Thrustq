import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  defaultNotificationPreference,
  type IssueStatus,
  isEmoji,
  issueStatusSchema,
  type NotificationType,
  notificationTypeSchema,
  pullRequestDataSchema,
  pullRequestPhrase,
} from '@thrustq/shared';
import { type SQL, sql } from 'drizzle-orm';
import { CLOCK, type Clock } from '../common/clock.js';
import { CONFIG, type Config } from '../config/config.js';
import { Database } from '../database/database.js';
import { issue, notification, notificationPreference, pageNotification } from '../database/schema.js';
import { Jobs } from '../jobs/jobs.js';
import type { DigestGroup } from '../mail/digest-email.js';
import { MailService } from '../mail/mail.service.js';
import { MailDeliveryError } from '../mail/mail-transport.js';
import { pageVisibleTo, projectVisibleTo } from '../permission/visibility.js';
import { DIGEST_CRON, notificationDigestJob } from './digest.job.js';
import { signUnsubscribeToken, UNSUBSCRIBE_KEY } from './unsubscribe-token.js';

/** P11: a notification is emailed only once it has been unread for this long. */
export const DIGEST_WAIT_MINUTES = 15;
/** P11: at most one email per person in this many minutes. The same number, on purpose: one digest, then a pause. */
export const DIGEST_INTERVAL_MINUTES = 15;
/**
 * A notification older than this is never emailed (an open point of #445). Without it, the first run after the digest
 * ships would email every unread `assigned` and `mentioned` made since #434, and turning an email switch on would email
 * the unread notifications of the last 90 days. A day also covers an outage of the job or of the mail provider.
 */
export const DIGEST_MAX_AGE_HOURS = 24;
/** Notifications in one email. The rest stay unemailed and go in the next one, 15 minutes later. */
export const DIGEST_MAX_ITEMS = 50;
/** People one run looks at. The rest are for the next run, which is five minutes away. */
export const DIGEST_MAX_PEOPLE = 200;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** What `run` did. */
export interface DigestRunResult {
  /** Emails sent. */
  emailed: number;
  /** Notifications in them. */
  notifications: number;
  /** People whose email was not sent: their notifications are back for the next run. */
  failed: number;
}

interface ClaimedRow extends Record<string, unknown> {
  id: string;
  workspace_id: string;
  workspace_name: string;
  workspace_slug: string;
  type: NotificationType;
  data: Record<string, unknown>;
  title: string;
  /** The issue's key, or `Initiative` or `Document` (#810). */
  issue_key: string;
  comment_id: string | null;
  actor_name: string | null;
  recipient: string;
  created_at: string | Date;
  /** Set for a `page_notification`. */
  initiative_id?: string | null;
  document_id?: string | null;
}

/** Where the item opens in the web app, under the workspace. */
export function notificationPath(row: {
  issueKey: string;
  commentId: string | null;
  initiativeId?: string | null;
  documentId?: string | null;
}): string {
  // An initiative's `commentId` is the id of one of its updates, not a comment to scroll to.
  if (row.initiativeId) return `initiative/${encodeURIComponent(row.initiativeId)}`;
  // The comment's permalink (#695): the issue or document page scrolls to it.
  const anchor = row.commentId ? `#comment-${row.commentId}` : '';
  if (row.documentId) return `documents/${encodeURIComponent(row.documentId)}${anchor}`;
  return `issue/${encodeURIComponent(row.issueKey)}${anchor}`;
}

const TYPE_LABELS: Record<NotificationType, string> = {
  assigned: 'Assigned to you',
  mentioned: 'Mentions',
  commented: 'Comments',
  status_changed: 'Status changes',
  reacted: 'Reactions',
  reminder: 'Reminders',
  due_soon: 'Due dates',
  initiative_updated: 'Initiative updates',
  pull_request: 'Pull requests',
};

const STATUS_LABELS: Record<IssueStatus, string> = {
  triage: 'Triage',
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In Progress',
  in_review: 'In Review',
  done: 'Done',
  canceled: 'Canceled',
  duplicate: 'Duplicate',
};

/** What happened, in a few words, from the actor's name. No comment text: the email names the issue and no more. */
export function describeChange(row: Pick<ClaimedRow, 'type' | 'data' | 'actor_name'>): string {
  // What came from GitHub from someone who isn't a connected member is recorded under an owner, who didn't do it.
  const actor = row.data.via === 'github' ? 'GitHub' : row.actor_name?.trim() || 'Someone';
  switch (row.type) {
    case 'assigned':
      return `${actor} assigned you`;
    case 'mentioned':
      return `${actor} mentioned you`;
    // Made by a job: nobody did it (#704).
    case 'reminder':
      return row.data.snooze === true ? 'Your snooze ended: it is back in triage' : 'Your reminder';
    case 'due_soon':
      if (row.data.sla === 'at_risk') return 'Its SLA is at risk';
      if (row.data.sla === 'breached') return 'Its SLA is breached';
      return row.data.overdue === true ? 'It is overdue' : 'It is due soon';
    case 'commented':
      return typeof row.data.parent_id === 'string' ? `${actor} replied` : `${actor} commented`;
    case 'reacted':
      // Only an emoji is written into an email: a `data` of another shape says no more than that there was one.
      return typeof row.data.emoji === 'string' && isEmoji(row.data.emoji)
        ? `${actor} reacted ${row.data.emoji}`
        : `${actor} reacted`;
    case 'initiative_updated':
      return `${actor} posted an update`;
    // Nobody here did it. The pull request's title stays out of the email, as a comment's text does.
    case 'pull_request': {
      const data = pullRequestDataSchema.safeParse(row.data);
      return data.success ? pullRequestPhrase(data.data) : 'Its pull request changed';
    }
    case 'status_changed': {
      const to = issueStatusSchema.safeParse(row.data.to);
      // The team's own name for it, where it says more than the category (#714).
      const name = typeof row.data.to_name === 'string' ? row.data.to_name : undefined;
      return to.success ? `${actor} moved it to ${name ?? STATUS_LABELS[to.data]}` : `${actor} changed the status`;
    }
  }
}

/**
 * The email digest (#445, P11). Every run (five minutes) finds the people with a notification that is unread, not yet
 * emailed, at least 15 minutes old and whose type has the email switch on, and sends each person at most one email.
 *
 * **Who and what.** A row counts only while all of this holds *now*: it is unread, `emailed_at` is null, it is 15 minutes
 * to 24 hours old (`DIGEST_MAX_AGE_HOURS`), the person can still see its issue (P8, the same visibility view as every
 * read), and the email switch of its type in its workspace is on (a row of the person for that workspace and type, else
 * the default of P11). A row that fails any of these stays as it is and is looked at again at the next run. At most one
 * email per person in 15 minutes: no email while any of their rows was emailed less than 15 minutes ago.
 *
 * **One email per person, grouped by workspace.** Switches are per workspace but the digest is per person, so one email
 * lists the rows of every workspace the person has, each workspace as a group with its own unsubscribe links.
 *
 * **Claim, then send.** Per person, one transaction takes a lock for that person, checks the pause, locks up to 50 rows
 * and sets `emailed_at` on them, then commits. The email goes out after the commit. So a second run, or a retry of the
 * job, never selects those rows again and never sends them twice. If the send fails, the rows are put back
 * (`emailed_at = null`) and the next run tries again; that is the whole retry, with no limit on the attempts, and a row
 * stops being tried when it is read, when it is 24 hours old, or when the cleanup deletes it. If the process dies
 * between the commit and the send, that email is lost (at most once): the rows stay unread in the Inbox.
 * A row that stays unread for days is emailed once, in the first digest after it is 15 minutes old, and never again.
 */
@Injectable()
export class NotificationDigest implements OnModuleInit {
  private readonly logger = new Logger(NotificationDigest.name);
  private readonly appUrl: string;

  constructor(
    private readonly jobs: Jobs,
    private readonly database: Database,
    private readonly mail: MailService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(UNSUBSCRIBE_KEY) private readonly key: Buffer,
    @Inject(CONFIG) config: Config,
  ) {
    this.appUrl = config.PUBLIC_APP_URL;
  }

  onModuleInit() {
    this.jobs.register(
      notificationDigestJob,
      async (_payload, { signal }) => void (await this.run(undefined, signal)),
      {
        cron: DIGEST_CRON,
        timeZone: 'UTC',
      },
    );
  }

  /** One run, as of `asOf` (the clock by default; a test passes the moment it wants). Throws when a send failed. */
  async run(asOf: Date = this.clock.now(), signal?: AbortSignal): Promise<DigestRunResult> {
    const result: DigestRunResult = { emailed: 0, notifications: 0, failed: 0 };
    const { rows } = await this.database.db.execute<{ user_id: string }>(this.candidates(asOf));
    for (const { user_id: userId } of rows) {
      if (signal?.aborted) break;
      try {
        const sent = await this.digestFor(userId, asOf);
        if (sent > 0) {
          result.emailed += 1;
          result.notifications += sent;
        }
      } catch {
        // Already logged, and the notifications are back. The others still get theirs.
        result.failed += 1;
      }
    }
    if (result.failed > 0) throw new Error(`${result.failed} notification digests were not sent`);
    return result;
  }

  /** The people one run looks at, oldest waiting notification first. A test reads its plan (#500). */
  candidates(asOf: Date): SQL {
    return sql`
      select w.user_id from (
        select n.user_id, n.created_at ${this.eligible(asOf)}
        union all
        select n.user_id, n.created_at ${this.eligiblePages(asOf)}
      ) as w
      group by w.user_id order by min(w.created_at), w.user_id limit ${DIGEST_MAX_PEOPLE}`;
  }

  /**
   * The rows a digest may take, as a `from … where` fragment over `notification as n` (and `issue as i`). Used both to
   * find the people and, again inside the claim, to pick their rows, so the two cannot disagree.
   */
  private eligible(asOf: Date, userId?: string): SQL {
    return sql`
      from ${notification} as n
      join ${issue} as i on i.id = n.issue_id
      where ${this.waiting(asOf, userId)}
        and i.deleted_at is null
        and ${projectVisibleTo(sql`n.user_id`, sql`i.project_id`)}`;
  }

  /** `eligible` for the notifications about initiatives and documents (#810), over `page_notification as n`. */
  private eligiblePages(asOf: Date, userId?: string): SQL {
    return sql`
      from ${pageNotification} as n
      where ${this.waiting(asOf, userId)}
        and ${pageVisibleTo(sql`n.user_id`, sql`n.workspace_id`, {
          initiativeId: sql`n.initiative_id`,
          documentId: sql`n.document_id`,
        })}`;
  }

  /** What holds for a row `n` of either table: unread, unsent and due, no email just now, and the switch on. */
  private waiting(asOf: Date, userId?: string): SQL {
    const iso = (offsetMs: number) => new Date(asOf.getTime() + offsetMs).toISOString();
    const emailOnByDefault = notificationTypeSchema.options.filter((type) => defaultNotificationPreference(type).email);
    const paused = (table: typeof notification | typeof pageNotification) => sql`not exists (
      select 1 from ${table} as sent
      where sent.user_id = n.user_id and sent.emailed_at > ${iso(-DIGEST_INTERVAL_MINUTES * MINUTE)}::timestamptz)`;
    return sql`n.read_at is null and n.emailed_at is null and n.snoozed_until is null
        and n.created_at <= ${iso(-DIGEST_WAIT_MINUTES * MINUTE)}::timestamptz
        and n.created_at > ${iso(-DIGEST_MAX_AGE_HOURS * HOUR)}::timestamptz
        ${userId === undefined ? sql`` : sql`and n.user_id = ${userId}::uuid`}
        and ${paused(notification)}
        and ${paused(pageNotification)}
        and coalesce(
          (select p.email from ${notificationPreference} as p
            where p.user_id = n.user_id and p.workspace_id = n.workspace_id and p.type = n.type),
          n.type in (${sql.join(
            emailOnByDefault.map((type) => sql`${type}`),
            sql`, `,
          )}))`;
  }

  /** Claims the person's rows, emails them, and gives them back if that fails. Returns how many it emailed. */
  private async digestFor(userId: string, asOf: Date): Promise<number> {
    const claimed = await this.claim(userId, asOf);
    if (claimed.length === 0) return 0;
    try {
      await this.send(userId, claimed);
      return claimed.length;
    } catch (error) {
      // The invitation worker does the same: the retry has to find what this run took.
      await this.release(
        claimed.map((row) => row.id),
        asOf,
      ).catch(() => this.logger.error({ event: 'notification_digest_release_failed', userId }));
      this.logger.warn({
        event: 'notification_digest_not_sent',
        userId,
        notifications: claimed.length,
        // A delivery error's message is safe to log; anything else gives its name only.
        error: error instanceof MailDeliveryError ? error.message : error instanceof Error ? error.name : 'unknown',
      });
      throw error;
    }
  }

  /** Marks up to `DIGEST_MAX_ITEMS` rows of the person emailed, in one transaction, and returns what the email needs. */
  private async claim(userId: string, asOf: Date): Promise<ClaimedRow[]> {
    return this.database.db.transaction(async (tx) => {
      // One run at a time per person, across API instances. A run that can't have it leaves the person to the other.
      const lock = await tx.execute<{ locked: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtextextended(${`notification-digest:${userId}`}, 0)) as locked`,
      );
      if (!lock.rows[0]?.locked) return [];
      // Locked rows (a person marking one read at this moment) are skipped. The rest of the checks are repeated here,
      // inside the lock, so the person is emailed only for what is still true.
      const pick = async (from: SQL, page: boolean) => {
        const found = await tx.execute<{ id: string; created_at: string | Date }>(sql`
          select n.id, n.created_at ${from}
          order by n.created_at, n.id limit ${DIGEST_MAX_ITEMS} for update of n skip locked`);
        return found.rows.map((row) => ({ id: row.id, at: new Date(row.created_at).getTime(), page }));
      };
      // The oldest of both tables together.
      const picked = [
        ...(await pick(this.eligible(asOf, userId), false)),
        ...(await pick(this.eligiblePages(asOf, userId), true)),
      ]
        .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
        .slice(0, DIGEST_MAX_ITEMS);
      const idsOf = (page: boolean) => {
        const ids = picked.filter((row) => row.page === page).map((row) => sql`${row.id}::uuid`);
        return ids.length > 0 ? sql.join(ids, sql`, `) : null;
      };
      const stamp = sql`emailed_at = ${asOf.toISOString()}::timestamptz`;
      const rows: ClaimedRow[] = [];
      const issueIds = idsOf(false);
      if (issueIds) {
        await tx.execute(sql`update ${notification} set ${stamp} where id in (${issueIds})`);
        const details = await tx.execute<ClaimedRow>(sql`
          select n.id, n.workspace_id, w.name as workspace_name, w.slug as workspace_slug, n.type, n.data,
            i.title, p.prefix || '-' || i.number as issue_key, n.comment_id, a.name as actor_name, r.email as recipient,
            n.created_at
          from notification as n
          join issue as i on i.id = n.issue_id
          join project as p on p.id = i.project_id
          join workspace as w on w.id = n.workspace_id
          join "user" as a on a.id = n.actor_id
          join "user" as r on r.id = n.user_id
          where n.id in (${issueIds})`);
        rows.push(...details.rows);
      }
      const pageIds = idsOf(true);
      if (pageIds) {
        await tx.execute(sql`update ${pageNotification} set ${stamp} where id in (${pageIds})`);
        const details = await tx.execute<ClaimedRow>(sql`
          select n.id, n.workspace_id, w.name as workspace_name, w.slug as workspace_slug, n.type, n.data,
            coalesce(d.title, g.name) as title,
            case when n.document_id is null then 'Initiative' else 'Document' end as issue_key,
            n.comment_id, a.name as actor_name, r.email as recipient, n.created_at, n.initiative_id, n.document_id
          from page_notification as n
          left join document as d on d.id = n.document_id
          left join initiative as g on g.id = n.initiative_id
          join workspace as w on w.id = n.workspace_id
          join "user" as a on a.id = n.actor_id
          join "user" as r on r.id = n.user_id
          where n.id in (${pageIds})`);
        rows.push(...details.rows);
      }
      // By workspace, then oldest first.
      const order = (row: ClaimedRow) =>
        `${row.workspace_name}\u0000${row.workspace_id}\u0000${new Date(row.created_at).toISOString()}${row.id}`;
      return rows.sort((a, b) => (order(a) < order(b) ? -1 : 1));
    });
  }

  /** Puts rows back that this run (`asOf`) marked and could not send. A row someone else marked since is left alone. */
  private async release(ids: readonly string[], asOf: Date): Promise<void> {
    const list = sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    for (const table of [notification, pageNotification]) {
      await this.database.db.execute(
        sql`update ${table} set emailed_at = null where id in (${list}) and emailed_at = ${asOf.toISOString()}::timestamptz`,
      );
    }
  }

  private async send(userId: string, rows: readonly ClaimedRow[]): Promise<void> {
    const [first] = rows;
    if (!first) return;
    const groups = new Map<string, DigestGroup>();
    for (const row of rows) {
      let group = groups.get(row.workspace_id);
      if (!group) {
        const slug = encodeURIComponent(row.workspace_slug);
        group = {
          workspaceName: row.workspace_name,
          inboxLink: new URL(`/${slug}/inbox`, this.appUrl).href,
          items: [],
          unsubscribe: [],
        };
        groups.set(row.workspace_id, group);
      }
      const path = notificationPath({
        issueKey: row.issue_key,
        commentId: row.comment_id,
        initiativeId: row.initiative_id,
        documentId: row.document_id,
      });
      group.items.push({
        issueKey: row.issue_key,
        title: row.title,
        what: describeChange(row),
        link: new URL(`/${encodeURIComponent(row.workspace_slug)}/${path}`, this.appUrl).href,
      });
      if (!group.unsubscribe.some((entry) => entry.label === TYPE_LABELS[row.type])) {
        group.unsubscribe.push({
          label: TYPE_LABELS[row.type],
          link: this.unsubscribePage({ userId, workspaceId: row.workspace_id, type: row.type }),
        });
      }
    }
    const all = signUnsubscribeToken(this.key, { userId, workspaceId: 'all', type: 'all' });
    await this.mail.sendNotificationDigest({
      to: first.recipient,
      groups: [...groups.values()],
      unsubscribeAllLink: this.unsubscribePage({ userId, workspaceId: 'all', type: 'all' }),
      unsubscribePostUrl: new URL(`/api/notifications/unsubscribe?token=${all}`, this.appUrl).href,
    });
  }

  /** The page the link opens. The token is in the fragment, which no server, proxy or Referer header ever sees. */
  private unsubscribePage(scope: Parameters<typeof signUnsubscribeToken>[1]): string {
    const url = new URL('/unsubscribe', this.appUrl);
    url.hash = `token=${signUnsubscribeToken(this.key, scope)}`;
    return url.href;
  }
}
