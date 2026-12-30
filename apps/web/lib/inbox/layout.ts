import type { ListLayout } from '../list/windowing';

/** The days the Inbox is told apart by, newest first. */
export type InboxGroup = 'today' | 'yesterday' | 'week' | 'older';

export const inboxGroupNames: Record<InboxGroup, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'Last 7 days',
  older: 'Older',
};

/** The group of a moment, by the person's own calendar days. One ahead of the clock is from today. */
export function inboxGroupOf(iso: string, now: Date): InboxGroup {
  const midnight = (daysAgo: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime();
  const at = Date.parse(iso);
  if (at >= midnight(0)) return 'today';
  if (at >= midnight(1)) return 'yesterday';
  return at >= midnight(6) ? 'week' : 'older';
}

export type InboxItem =
  | { kind: 'heading'; key: string; group: InboxGroup; count: number }
  | { kind: 'row'; key: string; notificationId: string };

/** The rows as one run, a heading before each day's. `times` says when each of `ids` is shown at, newest first. */
export function inboxItems(ids: readonly string[], times: readonly string[], now: Date): InboxItem[] {
  const items: InboxItem[] = [];
  let heading: Extract<InboxItem, { kind: 'heading' }> | undefined;
  for (const [index, notificationId] of ids.entries()) {
    const group = inboxGroupOf(times[index] ?? '', now);
    if (heading?.group !== group) {
      heading = { kind: 'heading', key: `group:${group}`, group, count: 0 };
      items.push(heading);
    }
    heading.count++;
    items.push({ kind: 'row', key: notificationId, notificationId });
  }
  return items;
}

/** The heights of a row and a heading, and the room around a heading: above all but the first, and under each. */
export type InboxHeights = { row: number; heading: number; above: number; under: number };

export function inboxLayout(items: readonly InboxItem[], { row, heading, above, under }: InboxHeights): ListLayout {
  const offsets = [0];
  let top = 0;
  for (const [index, item] of items.entries()) {
    top += item.kind === 'row' ? row : heading + under + (index === 0 ? 0 : above);
    offsets.push(top);
  }
  return { offsets };
}
