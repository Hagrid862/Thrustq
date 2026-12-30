import { z } from 'zod';

// Notifications (docs/roadmap-post-mvp.md, decisions P7 to P11): what the Inbox holds, who is subscribed to an issue and
// what each person wants to hear about. This file holds the pure rules, so the API and every client agree on the types
// and on the defaults a person has before they set anything.

/**
 * Why a notification exists (P7): `assigned` (the issue was assigned to you), `mentioned` (you were mentioned),
 * `commented` (a new comment on an issue you are subscribed to), `status_changed` (the status of an issue you are
 * subscribed to changed), `reacted` (someone added a reaction to your comment, or to the description of an issue you
 * created, #695), `reminder` (a reminder you set on an issue came due, #704) and `due_soon` (the due date of an issue
 * you follow is near or has passed, #704). The last two are made by a job, not by a person: their `actor_id` is the
 * recipient, and nothing shows it. They also carry triage and SLA notices (#708): a `reminder` with `{ snooze: true }`
 * (an issue you snoozed is back) and a `due_soon` with `{ sla: 'at_risk' | 'breached' }`.
 *
 * `pull_request` is the result of a pull request (or a GitLab merge request) linked to an issue you are subscribed to:
 * merged, closed, approved, changes requested or checks failed (`pullRequestDataSchema`). Nobody here did it, so its
 * `actor_id` is the recipient too.
 *
 * Documents and initiatives have notifications too (#810): `mentioned` and `commented` on a document, and
 * `initiative_updated` (a new status update of an initiative you are subscribed to).
 */
export const notificationTypeSchema = z.enum([
  'assigned',
  'mentioned',
  'commented',
  'status_changed',
  'reacted',
  'reminder',
  'due_soon',
  'initiative_updated',
  'pull_request',
]);

export type NotificationType = z.infer<typeof notificationTypeSchema>;

export const pullRequestResultSchema = z.enum(['merged', 'closed', 'approved', 'changes_requested', 'checks_failed']);
export type PullRequestResult = z.infer<typeof pullRequestResultSchema>;

/** The `data` of a `pull_request` notification. A source may add keys of its own. */
export const pullRequestDataSchema = z.object({
  result: pullRequestResultSchema,
  number: z.int().positive(),
  repository: z.string(),
  title: z.string(),
});
export type PullRequestData = z.infer<typeof pullRequestDataSchema>;

/** What happened to the pull request, as one phrase: "Pull request #12 merged". */
export function pullRequestPhrase({ result, number }: Pick<PullRequestData, 'result' | 'number'>): string {
  const what: Record<PullRequestResult, string> = {
    merged: 'merged',
    closed: 'closed without merging',
    approved: 'approved',
    changes_requested: 'needs changes',
    checks_failed: 'failed its checks',
  };
  return `Pull request #${number} ${what[result]}`;
}

/** The types a notification about an issue can have. */
export const ISSUE_NOTIFICATION_TYPES = notificationTypeSchema.exclude(['initiative_updated']).options;
/** The types a notification about a document or an initiative can have (#810). */
export const PAGE_NOTIFICATION_TYPES = notificationTypeSchema.extract([
  'mentioned',
  'commented',
  'initiative_updated',
]).options;

/** What a person has for one type until they set it: the in-app and the email switch. */
export interface NotificationPreferenceValues {
  readonly in_app: boolean;
  readonly email: boolean;
}

/**
 * P11: email is on for `assigned` and `mentioned` and off for the other types. The in-app switch is on for every type:
 * P11 names no default for it, so a person who has set nothing sees every notification in the Inbox.
 */
export function defaultNotificationPreference(type: NotificationType): NotificationPreferenceValues {
  return { in_app: true, email: type === 'assigned' || type === 'mentioned' };
}

/**
 * The switches a person has for `type`: their row when they set one, else the defaults. `row` is the preference row of
 * that person and type, or `undefined` when there is none.
 */
export function notificationPreferenceOf(
  type: NotificationType,
  row: Partial<NotificationPreferenceValues> | undefined,
): NotificationPreferenceValues {
  const defaults = defaultNotificationPreference(type);
  return { in_app: row?.in_app ?? defaults.in_app, email: row?.email ?? defaults.email };
}

/**
 * The types whose in-app switch the person has off, given their preference rows (the ones of one person in one
 * workspace). A type with no row has its default (on for every type). These are the rows the Inbox hides, so "Mark all
 * as read" leaves them alone (#491): the server (`notification.mark_all_read`) and the client's optimistic change both
 * call this, so they cannot disagree about what "all" means.
 */
export function typesWithInAppOff(rows: Iterable<{ type: NotificationType; in_app: boolean }>): NotificationType[] {
  const set = new Map<NotificationType, boolean>();
  for (const row of rows) set.set(row.type, row.in_app);
  return notificationTypeSchema.options.filter(
    (type) => !notificationPreferenceOf(type, { in_app: set.get(type) }).in_app,
  );
}
