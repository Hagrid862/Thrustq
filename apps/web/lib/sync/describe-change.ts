/**
 * A queued change in words (#678): what it does and to which issue, and the text the person typed into it. Pure; it
 * reads the store, which holds the change as the person sees it, so a change of a row that is gone names less.
 */
import { hasIssueNumber, type IssuePriority, type IssueStatus, type MutationName } from '@thrustq/shared';
import { priorityNames } from '../../components/priority-icon';
import { statusNames } from '../../components/status-icon';
import { dueLabel } from '../board/format-due';
import { issueKey } from '../issue/issue-key';
import type { QueueEntry } from '../local-db';
import type { Query } from '../store/query';

export type ChangeText = {
  /** "New comment on WEB-12 “Dark mode flickers”". */
  summary: string;
  /** What the person typed, each under its field's name. */
  fields: { label: string; text: string }[];
};

type Args = Record<string, unknown>;

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const named = (name: string | null | undefined) => (name ? ` “${name}”` : '');

/** "WEB-12 “Title”"; without the title where the change is about the text itself. */
function issueName(query: Query, id: unknown, withTitle = true): string {
  const issue = typeof id === 'string' ? query.row('issue', id) : undefined;
  if (!issue) return 'an issue';
  // Not numbered by the server yet: the title is all there is to call it.
  if (!hasIssueNumber(issue)) return `the new issue${named(issue.title)}`;
  const project = query.row('project', issue.project_id);
  if (!project) return `the issue${named(issue.title)}`;
  return `${issueKey(project.prefix, issue)}${withTitle ? named(issue.title) : ''}`;
}

const commentIssue = (query: Query, id: unknown) =>
  issueName(query, typeof id === 'string' ? query.row('comment', id)?.issue_id : undefined);

const label = (query: Query, id: unknown) => named(typeof id === 'string' ? query.row('label', id)?.name : null);

function savedView(query: Query, id: unknown): string {
  return `saved view${named(typeof id === 'string' ? query.row('saved_view', id)?.name : null)}`;
}

function dashboard(query: Query, id: unknown): string {
  return `dashboard${named(typeof id === 'string' ? query.row('dashboard', id)?.name : null)}`;
}

function documentName(query: Query, id: unknown): string {
  const title = typeof id === 'string' ? query.row('document', id)?.title : undefined;
  return title ? `the document “${title}”` : 'a document';
}

const commentDocument = (query: Query, id: unknown) =>
  documentName(query, typeof id === 'string' ? query.row('document_comment', id)?.document_id : undefined);

/** Every mutation has words of its own: a new one without them is a type error. */
const summaries: Record<MutationName, (query: Query, args: Args) => string> = {
  'issue.create': (query, args) => {
    const project = typeof args.project_id === 'string' ? query.row('project', args.project_id) : undefined;
    return `New issue${named(text(args.title))}${project ? ` in ${project.name}` : ''}`;
  },
  'issue.set_title': (query, args) => `New title of ${issueName(query, args.issue_id, false)}`,
  'issue.set_description': (query, args) => `Description of ${issueName(query, args.issue_id)}`,
  'issue.set_status': (query, args) => {
    const own = typeof args.status_id === 'string' ? query.row('team_status', args.status_id)?.name : undefined;
    const status = own ?? statusNames[args.status as IssueStatus];
    return `Status of ${issueName(query, args.issue_id)}${status ? `, changed to ${status}` : ''}`;
  },
  'issue.snooze': (query, args) =>
    args.until === null
      ? `Return of ${issueName(query, args.issue_id)} to the triage queue`
      : `Snooze of ${issueName(query, args.issue_id)}`,
  'issue.mark_duplicate': (query, args) => `Duplicate mark on ${issueName(query, args.issue_id)}`,
  'issue.set_priority': (query, args) => {
    const priority = priorityNames[args.priority as IssuePriority];
    return `Priority of ${issueName(query, args.issue_id)}${priority ? `, changed to ${priority}` : ''}`;
  },
  'issue.set_assignee': (query, args) => {
    const issue = issueName(query, args.issue_id);
    if (args.assignee_id === null) return `Assignee of ${issue} removed`;
    const person = typeof args.assignee_id === 'string' ? query.row('user', args.assignee_id) : undefined;
    const name = person?.name ?? person?.email;
    return `Assignee of ${issue}${name ? `, changed to ${name}` : ''}`;
  },
  'issue.add_label': (query, args) => `Label${label(query, args.label_id)} added to ${issueName(query, args.issue_id)}`,
  'issue.remove_label': (query, args) =>
    `Label${label(query, args.label_id)} removed from ${issueName(query, args.issue_id)}`,
  'issue.set_due_date': (query, args) => {
    const issue = issueName(query, args.issue_id);
    const due = text(args.due_date);
    return due ? `Due date of ${issue}, changed to ${dueLabel(due)}` : `Due date of ${issue} removed`;
  },
  'issue.set_parent': (query, args) => `Parent of ${issueName(query, args.issue_id)}`,
  'issue.set_cycle': (query, args) => `Cycle of ${issueName(query, args.issue_id)}`,
  'issue.set_estimate': (query, args) => `Estimate of ${issueName(query, args.issue_id)}`,
  'issue.set_milestone': (query, args) => `Milestone of ${issueName(query, args.issue_id)}`,
  'issue.move': (query, args) => `Move of ${issueName(query, args.issue_id)} to another project`,
  'issue.delete': (query, args) => `Deletion of ${issueName(query, args.issue_id)}`,
  'issue.restore': (query, args) => `Restoring of ${issueName(query, args.issue_id)}`,
  'issue.archive': (query, args) => `Archiving of ${issueName(query, args.issue_id)}`,
  'issue.unarchive': (query, args) => `Unarchiving of ${issueName(query, args.issue_id)}`,
  'issue_relation.add': (query, args) => `New relation of ${issueName(query, args.issue_id)}`,
  'issue_relation.remove': (query, args) => `Removal of a relation of ${issueName(query, args.issue_id)}`,
  'comment.create': (query, args) =>
    `${args.parent_id ? 'New reply' : 'New comment'} on ${issueName(query, args.issue_id)}`,
  'comment.edit': (query, args) => `Edit of a comment on ${commentIssue(query, args.comment_id)}`,
  'comment.delete': (query, args) => `Deletion of a comment on ${commentIssue(query, args.comment_id)}`,
  'comment.set_resolved': (query, args) =>
    `${args.resolved ? 'Resolving' : 'Reopening'} a thread on ${commentIssue(query, args.comment_id)}`,
  'reaction.add': (query, args) => `Reaction ${text(args.emoji) ?? ''} on ${issueName(query, args.issue_id)}`,
  'reaction.remove': (query, args) =>
    `Removal of a reaction ${text(args.emoji) ?? ''} on ${issueName(query, args.issue_id)}`,
  'label.create': (_, args) => `New label${named(text(args.name))}`,
  'label.update': (query, args) => `Changes to the label${label(query, args.label_id)}`,
  'label.delete': (query, args) => `Delete the label${label(query, args.label_id)}`,
  'label.merge': (query, args) =>
    `Merge the label${label(query, args.label_id)} into${label(query, args.into_label_id) || ' another one'}`,
  'assignment.mark_seen': (query, args) => `“New” marker of ${issueName(query, args.issue_id)}`,
  'assignment.mark_all_seen': () => 'All “New” markers marked as seen',
  'saved_view.create': (_, args) => `New saved view${named(text(args.name))}`,
  'saved_view.update': (query, args) => `Changes to the ${savedView(query, args.saved_view_id)}`,
  'saved_view.delete': (query, args) => `Deletion of the ${savedView(query, args.saved_view_id)}`,
  'saved_view.set_sharing': (query, args) => `Sharing of the ${savedView(query, args.saved_view_id)}`,
  'saved_view.set_display': (query, args) => `Display options of the ${savedView(query, args.saved_view_id)}`,
  'dashboard.create': (_, args) => `New dashboard${named(text(args.name))}`,
  'dashboard.rename': (query, args) => `New name of the ${dashboard(query, args.dashboard_id)}`,
  'dashboard.add_chart': (query, args) => `New chart on the ${dashboard(query, args.dashboard_id)}`,
  'dashboard.remove_chart': (query, args) => `Removal of a chart from the ${dashboard(query, args.dashboard_id)}`,
  'dashboard.set_sharing': (query, args) => `Sharing of the ${dashboard(query, args.dashboard_id)}`,
  'dashboard.delete': (query, args) => `Deletion of the ${dashboard(query, args.dashboard_id)}`,
  'notification.mark_read': () => 'A notification marked as read',
  'notification.mark_unread': () => 'A notification marked as unread',
  'notification.mark_all_read': () => 'All notifications marked as read',
  'notification.snooze': () => 'A snoozed notification',
  'notification.delete': () => 'Deletion of a notification',
  'notification.delete_all': () => 'Deletion of notifications',
  'notification.set_archived': () => 'Archiving of a notification',
  'notification.archive_all': () => 'Archiving of notifications',
  'issue.set_reminder': (query, args) => `Reminder on ${issueName(query, args.issue_id)}`,
  'issue.subscribe': (query, args) => `Subscription to ${issueName(query, args.issue_id)}`,
  'issue.unsubscribe': (query, args) => `End of the subscription to ${issueName(query, args.issue_id)}`,
  'notification_preference.set': () => 'A notification setting',
  'preference.set_group_collapsed': () => 'A collapsed or open group of a list',
  'document.create': (_, args) => `New document${named(text(args.title))}`,
  'document.set_title': (query, args) => `New title of ${documentName(query, args.document_id)}`,
  'document.set_content': (query, args) => `Text of ${documentName(query, args.document_id)}`,
  'document.set_appearance': (query, args) => `Icon of ${documentName(query, args.document_id)}`,
  'document.react': (query, args) => `Reaction ${text(args.emoji) ?? ''} on ${documentName(query, args.document_id)}`,
  'document.move': (query, args) => `Move of ${documentName(query, args.document_id)}`,
  'document.delete': (query, args) => `Deletion of ${documentName(query, args.document_id)}`,
  'document.restore': (query, args) => `Restoring of ${documentName(query, args.document_id)}`,
  'document_comment.create': (query, args) =>
    `${args.parent_id ? 'New reply' : 'New comment'} on ${documentName(query, args.document_id)}`,
  'document_comment.edit': (query, args) => `Edit of a comment on ${commentDocument(query, args.document_comment_id)}`,
  'document_comment.delete': (query, args) =>
    `Deletion of a comment on ${commentDocument(query, args.document_comment_id)}`,
  'document_comment.set_resolved': (query, args) =>
    `${args.resolved ? 'Resolving' : 'Reopening'} a thread on ${commentDocument(query, args.document_comment_id)}`,
  'document_comment.react': (query, args) =>
    `Reaction ${text(args.emoji) ?? ''} on a comment on ${commentDocument(query, args.document_comment_id)}`,
  'favorite.add': () => 'New favorite',
  'favorite.remove': () => 'Removal of a favorite',
  'favorite.move': () => 'New order of your favorites',
  'user.set_name': () => 'New name of yours',
  'workspace.rename': () => 'New name of the workspace',
  'workspace.leave': () => 'Leaving the workspace',
  'workspace.delete': () => 'Deletion of the workspace',
  'workspace.restore': () => 'Keeping the workspace',
  'workspace_member.set_role': () => 'New role of a member',
  'workspace_member.remove': () => 'Removal of a member from the workspace',
  'team.create': (_, args) => `New team${named(text(args.name))}`,
  'team.rename': () => 'New name of a team',
  'team.set_access': () => 'Who can see a team',
  'team.set_parent': () => 'Parent of a team',
  'team.join': () => 'Joining a team',
  'team.leave': () => 'Leaving a team',
  'team_member.add': () => 'New member of a team',
  'team_member.remove': () => 'Removal of a team member',
  'team.set_cycle_settings': () => 'Cycle settings of a team',
  'team.set_estimate_scale': () => 'Estimate scale of a team',
  'team_status.create': (_, args) => `New status${named(text(args.name))}`,
  'team_status.update': () => 'Change to a status of a team',
  'team_status.delete': () => 'Deletion of a status of a team',
  'team_status.reorder': () => 'New order of the statuses of a team',
  'team.set_lifecycle_settings': () => 'Auto-close and auto-archive of a team',
  'team.set_triage': () => 'Triage queue of a team',
  'team.set_sla_rules': () => 'SLA rules of a team',
  'cycle.rename': () => 'New name of a cycle',
  'team.set_cycle_options': () => 'Cycle settings of a team',
  'cycle.set_description': () => 'Description of a cycle',
  'cycle.set_dates': () => 'New dates of a cycle',
  'cycle.end': () => 'Ending a cycle early',
  'project.create': (_, args) => `New project${named(text(args.name))}`,
  'project.rename': () => 'New name of a project',
  'project.set_access': () => 'Access to a project',
  'project.archive': () => 'Archiving of a project',
  'project.unarchive': () => 'Unarchiving of a project',
  'project.set_overview': () => 'Overview of a project',
  'milestone.create': (_, args) => `New milestone${named(text(args.name))}`,
  'milestone.update': () => 'Change of a milestone',
  'milestone.delete': () => 'Deletion of a milestone',
  'project_update.create': () => 'New project update',
  'project_update.edit': () => 'Edit of a project update',
  'project_update.delete': () => 'Deletion of a project update',
  'initiative.create': (_, args) => `New initiative${named(text(args.name))}`,
  'initiative.update': () => 'Change of an initiative',
  'initiative.delete': () => 'Deletion of an initiative',
  'initiative.subscribe': () => 'Subscription to an initiative',
  'initiative.unsubscribe': () => 'Unsubscription from an initiative',
  'initiative.add_project': () => 'New project of an initiative',
  'initiative.remove_project': () => 'Removal of a project from an initiative',
  'initiative_update.create': () => 'New initiative update',
  'initiative_update.edit': () => 'Edit of an initiative update',
  'initiative_update.delete': () => 'Deletion of an initiative update',
  'project_update_comment.create': () => 'New comment on a project update',
  'project_update_comment.edit': () => 'Edit of a comment on a project update',
  'project_update_comment.delete': () => 'Deletion of a comment on a project update',
  'project_update_reaction.add': () => 'Reaction on a project update',
  'project_update_reaction.remove': () => 'Removal of a reaction on a project update',
  'document.subscribe': (query, args) => `Subscription to ${documentName(query, args.document_id)}`,
  'document.unsubscribe': (query, args) => `Unsubscribing from ${documentName(query, args.document_id)}`,
  'document_template.create': (_, args) => `New document template${named(text(args.name))}`,
  'document_template.update': (_, args) => `Change of the document template${named(text(args.name))}`,
  'document_template.delete': () => 'Deletion of a document template',
  'issue_template.create': (_, args) => `New template${named(text(args.name))}`,
  'issue_template.update': (_, args) => `Change of the template${named(text(args.name))}`,
  'issue_template.delete': () => 'Deletion of a template',
  'project_member.add': () => 'New member of a project',
  'project_member.remove': () => 'Removal of a project member',
};

const FIELDS = [
  ['title', 'Title'],
  ['name', 'Name'],
  ['description', 'Description'],
  ['body', 'Comment'],
] as const;

export function describeChange(query: Query, { name, args }: Pick<QueueEntry, 'name' | 'args'>): ChangeText {
  // An entry of an older build may name a mutation this one does not have.
  const summary = Object.hasOwn(summaries, name) ? summaries[name as MutationName](query, args) : 'A change';
  const fields = FIELDS.flatMap(([key, field]) => {
    const value = text(args[key]);
    return value === null ? [] : [{ label: field, text: value }];
  });
  return { summary, fields };
}
