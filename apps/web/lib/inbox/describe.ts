import {
  type IssueStatus,
  isEmoji,
  issueStatusSchema,
  type NotificationType,
  pullRequestDataSchema,
  pullRequestPhrase,
  type SyncRow,
} from '@thrustq/shared';
import { statusNames } from '../../components/status-icon';
import { listDate } from '../list/format-date';
import { isSystemNotification } from './filters';

/**
 * What a notification says after who did it (P7): "commented", "replied", "reacted 👍", "assigned you", "mentioned you",
 * "Status: In Review".
 * The status is the one the change set (`data.to`, written by the server); a row whose `data` isn't that, which a
 * newer server could send, says "Status changed" rather than failing.
 */
export function notificationWhat(notification: Pick<SyncRow<'notification'>, 'type' | 'data'>): string {
  const labels: Record<Exclude<NotificationType, 'status_changed'>, string> = {
    assigned: 'assigned you',
    mentioned: 'mentioned you',
    commented: 'commented',
    reacted: 'reacted',
    reminder: 'Reminder',
    due_soon: 'Due soon',
    initiative_updated: 'posted an update',
    // A newer server could send a result this build doesn't know.
    pull_request: 'Pull request updated',
  };
  if (notification.type === 'pull_request') {
    const data = pullRequestDataSchema.safeParse(notification.data);
    return data.success ? pullRequestPhrase(data.data) : labels.pull_request;
  }
  // A job's notices about triage and SLAs share the types of a reminder and a due date (#708).
  if (notification.type === 'reminder' && notification.data.snooze === true) return 'Back in triage';
  if (notification.type === 'due_soon' && notification.data.sla === 'at_risk') return 'SLA at risk';
  if (notification.type === 'due_soon' && notification.data.sla === 'breached') return 'SLA breached';
  if (notification.type === 'due_soon' && notification.data.overdue === true) return 'Overdue';
  if (notification.type === 'commented' && typeof notification.data.parent_id === 'string') return 'replied';
  const { emoji } = notification.data;
  if (notification.type === 'reacted' && typeof emoji === 'string' && isEmoji(emoji)) return `reacted ${emoji}`;
  if (notification.type !== 'status_changed') return labels[notification.type];
  const to = issueStatusSchema.safeParse(notification.data.to);
  // The team's name (#714) where the notification has it.
  const { to_name: name } = notification.data;
  if (typeof name === 'string' && name) return `Status: ${name}`;
  return to.success ? `Status: ${statusNames[to.data as IssueStatus]}` : 'Status changed';
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The time of a row: "now", "5m", "3h", "2d" and, from a week on, the date of a list row ("Dec 6"). */
export function inboxTime(iso: string, now: Date = new Date()): string {
  const age = now.getTime() - new Date(iso).getTime();
  if (age < MINUTE) return 'now';
  if (age < HOUR) return `${Math.floor(age / MINUTE)}m`;
  if (age < DAY) return `${Math.floor(age / HOUR)}h`;
  if (age < 7 * DAY) return `${Math.floor(age / DAY)}d`;
  return listDate(iso, now);
}

/**
 * The row as one phrase, for the row's accessible name and the announcements: "Ada commented", "Ada assigned you",
 * and with a comma before a status, which isn't a verb: "Ada, Status: In Review".
 */
export function notificationPhrase(who: string, notification: Pick<SyncRow<'notification'>, 'type' | 'data'>): string {
  const what = notificationWhat(notification);
  if (isSystemNotification(notification.type)) return what;
  return notification.type === 'status_changed' ? `${who}, ${what}` : `${who} ${what}`;
}
