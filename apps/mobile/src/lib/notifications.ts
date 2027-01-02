import type { NotificationEntry, NotificationPage } from '@thrustq/shared';
import { formatAgo, personName } from './format';
import { STATUS_NAMES } from './issue-meta';

const WHAT = {
  assigned: 'assigned you',
  mentioned: 'mentioned you',
  commented: 'commented',
  reacted: 'reacted',
  reminder: 'Reminder',
  due_soon: 'Due soon',
  initiative_updated: 'posted an update',
  pull_request: 'Pull request updated',
  status_changed: 'Status changed',
} satisfies Record<NotificationEntry['type'], string>;

const PULL_REQUEST: Record<string, string> = {
  merged: 'merged',
  closed: 'closed without merging',
  approved: 'approved',
  changes_requested: 'needs changes',
  checks_failed: 'failed its checks',
};

/** A notification no person caused: the server fills `actor` with the reader. */
export const isSystem = ({ type }: Pick<NotificationEntry, 'type'>): boolean =>
  type === 'reminder' || type === 'due_soon' || type === 'pull_request';

/** What happened, in the words the web app's Inbox uses. `data` a newer server shapes differently says less. */
export function notificationWhat({ type, data }: Pick<NotificationEntry, 'type' | 'data'>): string {
  if (type === 'pull_request') {
    const result = typeof data.result === 'string' ? PULL_REQUEST[data.result] : undefined;
    return result && typeof data.number === 'number' ? `Pull request #${data.number} ${result}` : WHAT.pull_request;
  }
  if (type === 'reminder' && data.snooze === true) return 'Back in triage';
  if (type === 'due_soon' && data.sla === 'at_risk') return 'SLA at risk';
  if (type === 'due_soon' && data.sla === 'breached') return 'SLA breached';
  if (type === 'due_soon' && data.overdue === true) return 'Overdue';
  if (type === 'commented' && typeof data.parent_id === 'string') return 'replied';
  if (type === 'reacted' && typeof data.emoji === 'string') return `reacted ${data.emoji}`;
  if (type === 'status_changed') {
    if (typeof data.to_name === 'string' && data.to_name) return `Status: ${data.to_name}`;
    const name = typeof data.to === 'string' ? STATUS_NAMES[data.to as keyof typeof STATUS_NAMES] : undefined;
    return name ? `Status: ${name}` : WHAT.status_changed;
  }
  return WHAT[type] ?? 'updated';
}

/**
 * Who a notification shows. What came from GitHub from someone who is no connected member is recorded under an owner of
 * the workspace, who didn't do it.
 */
export const notificationActor = ({ id, actor, data }: NotificationEntry): NotificationEntry['actor'] =>
  data.via === 'github' ? { id, name: 'GitHub' } : actor;

/** "Ada commented", "Ada · Status: Done", or the notice alone when no person caused it. */
export function notificationPhrase(item: NotificationEntry): string {
  const what = notificationWhat(item);
  if (isSystem(item)) return what;
  const actor = notificationActor(item);
  const who = actor.name ?? personName(actor);
  return item.type === 'status_changed' ? `${who} · ${what}` : `${who} ${what}`;
}

export type DayGroup = 'Today' | 'Yesterday' | 'Last 7 days' | 'Older';

export function dayGroupOf(timestamp: string, now: Date): DayGroup {
  const midnight = (daysAgo: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime();
  const at = Date.parse(timestamp);
  if (at >= midnight(0)) return 'Today';
  if (at >= midnight(1)) return 'Yesterday';
  return at >= midnight(6) ? 'Last 7 days' : 'Older';
}

export type InboxRow =
  | { type: 'header'; key: string; title: DayGroup }
  | { type: 'item'; key: string; item: NotificationEntry };

/**
 * Newest first under the days, read and unread together as in the web app, so a row stays where it is when it is read.
 * An older instance answers unread first, so the order is made here too.
 */
export function inboxRows(items: readonly NotificationEntry[], now = new Date()): InboxRow[] {
  const rows: InboxRow[] = [];
  let group: DayGroup | undefined;
  const sorted = [...new Map(items.map((item) => [item.id, item])).values()].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );
  for (const item of sorted) {
    const next = dayGroupOf(item.created_at, now);
    if (next !== group) {
      group = next;
      rows.push({ type: 'header', key: `group:${next}`, title: next });
    }
    rows.push({ type: 'item', key: item.id, item });
  }
  return rows;
}

/** The unread ones of a list that has them first, with a "+" when there may be more: "12", "99+". */
export function unreadLabel(pages: readonly NotificationPage[] | undefined): string | null {
  const items = pages?.flatMap((page) => page.items) ?? [];
  const unread = items.filter((item) => item.read_at === null).length;
  if (!unread) return null;
  if (unread > 99) return '99+';
  const more = Boolean(pages?.at(-1)?.next_cursor) && items.at(-1)?.read_at === null;
  return `${unread}${more ? '+' : ''}`;
}

export const notificationTime = (timestamp: string, now = new Date()): string =>
  formatAgo(timestamp, now)
    .replace('just now', 'now')
    .replace(' min ago', 'm')
    .replace(' h ago', 'h')
    .replace(' d ago', 'd');
