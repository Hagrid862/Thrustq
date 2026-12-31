/**
 * The filters of the Inbox (#704), per browser and workspace: which types, from whom, about which teams' and
 * projects' issues, only the unread ones, and whether snoozed and archived ones show.
 */
import { type NotificationType, notificationTypeSchema } from '@thrustq/shared';

/** The fields whose values are picked from a list. */
export const INBOX_FILTER_FIELDS = ['type', 'from', 'team', 'project'] as const;
export type InboxFilterField = (typeof INBOX_FILTER_FIELDS)[number];

export type InboxFilters = Readonly<Record<InboxFilterField, readonly string[]>> & {
  readonly unreadOnly: boolean;
  readonly showSnoozed: boolean;
  readonly showArchived: boolean;
};

export const NO_INBOX_FILTERS: InboxFilters = {
  type: [],
  from: [],
  team: [],
  project: [],
  unreadOnly: false,
  showSnoozed: false,
  showArchived: false,
};

export const INBOX_FIELD_NAMES: Readonly<Record<InboxFilterField, string>> = {
  type: 'Type',
  from: 'From',
  team: 'Team',
  project: 'Project',
};

export const INBOX_TYPE_NAMES: Readonly<Record<NotificationType, string>> = {
  assigned: 'Assigned to you',
  mentioned: 'Mentions',
  commented: 'New comments',
  status_changed: 'Status changes',
  reacted: 'Reactions',
  reminder: 'Reminders',
  due_soon: 'Due dates',
  initiative_updated: 'Initiative updates',
  pull_request: 'Pull requests',
};

/** A notification no person here caused (#704): the row shows no one, though `actor_id` is filled in. */
export function isSystemNotification(type: NotificationType): boolean {
  return type === 'reminder' || type === 'due_soon' || type === 'pull_request';
}

export function isInboxFiltering(filters: InboxFilters): boolean {
  const fields = INBOX_FILTER_FIELDS.some((field) => filters[field].length > 0);
  return fields || filters.unreadOnly || filters.showSnoozed || filters.showArchived;
}

export function toggleInboxValue(filters: InboxFilters, field: InboxFilterField, value: string): InboxFilters {
  const values = filters[field];
  const next = values.includes(value) ? values.filter((kept) => kept !== value) : [...values, value];
  return { ...filters, [field]: next };
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];

/** What was stored, or no filters for anything unreadable; a type this build doesn't know is dropped. */
export function parseInboxFilters(text: string | null): InboxFilters {
  if (text === null) return NO_INBOX_FILTERS;
  try {
    const stored = JSON.parse(text) as Record<string, unknown> | null;
    if (!stored || typeof stored !== 'object') return NO_INBOX_FILTERS;
    return {
      type: strings(stored.type).filter((type) => notificationTypeSchema.safeParse(type).success),
      from: strings(stored.from),
      team: strings(stored.team),
      project: strings(stored.project),
      unreadOnly: stored.unreadOnly === true,
      showSnoozed: stored.showSnoozed === true,
      showArchived: stored.showArchived === true,
    };
  } catch {
    return NO_INBOX_FILTERS;
  }
}
