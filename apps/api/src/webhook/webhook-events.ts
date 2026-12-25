import {
  type ActivityEventKind,
  DEFAULT_TEAM_STATUS_NAMES,
  issueStatusSchema,
  type WebhookEvent,
} from '@thrustq/shared';

// How an Activity entry (the row the change log points at) becomes a webhook event (#443, P12, P13). The events of
// issues and their comments come from the Activity because it says what happened: the change log alone says only that a
// row was written. The events of what has no Activity are in `webhook-resources.ts`.

/**
 * The event of an Activity kind, or null for the kinds that are no event: relations (the other end of one may be an
 * issue the receiver can't see, and no event is defined for them).
 */
export function eventOfKind(kind: ActivityEventKind): WebhookEvent | null {
  switch (kind) {
    case 'issue_created':
      return 'issue.created';
    case 'moved':
      return 'issue.moved';
    case 'comment_created':
      return 'comment.created';
    case 'comment_edited':
    case 'comment_resolved':
    case 'comment_unresolved':
      return 'comment.updated';
    case 'comment_deleted':
      return 'comment.deleted';
    // Only that it went to the trash, with its key: nothing else of an issue there is sent.
    case 'deleted':
      return 'issue.deleted';
    case 'relation_added':
    case 'relation_removed':
      return null;
    default:
      return 'issue.updated';
  }
}

/**
 * One field an `issue.updated` event says changed. The values are the ones the Activity entry holds: code names, dates,
 * and ids of people, labels, cycles and issues (ids, never a name or a project of another scope).
 */
export type ChangedField =
  | { field: 'title' | 'status' | 'priority' | 'due_date' | 'estimate' | 'parent'; from: unknown; to: unknown }
  /** `from` and `to` are the categories; the rest names the team's status on each side (#810). */
  | {
      field: 'status';
      from: unknown;
      to: unknown;
      from_status_id?: string;
      from_status_name?: string;
      to_status_id?: string;
      to_status_name?: string;
    }
  | { field: 'description'; version: unknown }
  | { field: 'assignee'; from: unknown; to: unknown; reason: unknown }
  | { field: 'cycle'; from: unknown; to: unknown; reason: unknown }
  | { field: 'milestone'; from: unknown; to: unknown; reason: unknown }
  | { field: 'archived' | 'deleted'; from: boolean; to: boolean }
  | { field: 'labels'; added: unknown }
  | { field: 'labels'; removed: unknown };

const scalar = (value: unknown): string | number | boolean | null =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : null;

/**
 * The team's status on one side of a status change. The Activity names it only where it says more than the category, so
 * without a name it is the category's default one. Nothing for an entry without the id: one from before ids were kept,
 * or of an issue that has since moved to another team.
 */
function teamStatusOf(side: 'from' | 'to', data: Record<string, unknown>): Record<string, string> {
  const id = data[`${side}_id`];
  const category = issueStatusSchema.safeParse(data[side]);
  if (typeof id !== 'string' || !category.success) return {};
  const name = data[`${side}_name`];
  return {
    [`${side}_status_id`]: id,
    [`${side}_status_name`]: typeof name === 'string' ? name : DEFAULT_TEAM_STATUS_NAMES[category.data],
  };
}

/** The field an Activity entry of an `issue.updated` kind says changed, read from its `data`. */
export function changedFieldOf(kind: ActivityEventKind, data: Record<string, unknown>): ChangedField | null {
  const change = (field: 'title' | 'status' | 'priority' | 'due_date' | 'estimate' | 'parent'): ChangedField => ({
    field,
    from: scalar(data.from),
    to: scalar(data.to),
  });
  switch (kind) {
    case 'title_changed':
      return change('title');
    case 'status_changed':
      return { ...change('status'), ...teamStatusOf('from', data), ...teamStatusOf('to', data) } as ChangedField;
    case 'priority_changed':
      return change('priority');
    case 'due_date_changed':
      return change('due_date');
    case 'estimate_changed':
      return change('estimate');
    case 'parent_changed':
      return change('parent');
    case 'description_changed':
      return { field: 'description', version: scalar(data.version) };
    case 'assignee_changed':
      return { field: 'assignee', from: scalar(data.from), to: scalar(data.to), reason: scalar(data.reason) };
    case 'cycle_changed':
      return { field: 'cycle', from: scalar(data.from), to: scalar(data.to), reason: scalar(data.reason) };
    case 'milestone_changed':
      return { field: 'milestone', from: scalar(data.from), to: scalar(data.to), reason: scalar(data.reason) };
    case 'cycle_rollover':
      return { field: 'cycle', from: scalar(data.from), to: scalar(data.to), reason: 'rollover' };
    case 'archived':
      return { field: 'archived', from: false, to: true };
    case 'unarchived':
      return { field: 'archived', from: true, to: false };
    // A deletion is `issue.deleted`, so this is the only change about the trash: the issue is back.
    case 'restored':
      return { field: 'deleted', from: true, to: false };
    case 'label_added':
      return { field: 'labels', added: scalar(data.label_id) };
    case 'label_removed':
      return { field: 'labels', removed: scalar(data.label_id) };
    default:
      return null;
  }
}
