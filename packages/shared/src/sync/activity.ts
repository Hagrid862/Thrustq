import type { ActivityEventKind } from '../issue.js';
import type { MutationName } from './mutations.js';

/**
 * Which Activity kinds each mutation writes (data model, `activity_event`; one entry per change). `[]` is a mutation
 * that changes no issue or comment: it records no Activity. The web client keeps a sentence for every kind, and a test
 * walks the mutation registry against this list, so a new mutation can't ship without Activity wording or without
 * saying that it has none.
 *
 * `assignee_changed` also appears on every mutation that takes away someone's access: the unassignment of D9 is an
 * entry with `reason: 'lost_access'`, recorded as the person whose action caused it.
 */
export const mutationActivityKinds = {
  'issue.create': ['issue_created'],
  'issue.set_title': ['title_changed'],
  'issue.set_description': ['description_changed'],
  // `cycle_changed`: the team's cycles add an issue that gets an active status.
  'issue.set_status': ['status_changed', 'unarchived', 'cycle_changed'],
  'issue.set_priority': ['priority_changed'],
  'issue.set_assignee': ['assignee_changed'],
  'issue.add_label': ['label_added', 'label_removed'],
  'issue.remove_label': ['label_removed'],
  'issue.set_due_date': ['due_date_changed'],
  'issue.set_parent': ['parent_changed'],
  'issue.set_cycle': ['cycle_changed'],
  'issue.set_milestone': ['milestone_changed'],
  'issue.set_estimate': ['estimate_changed'],
  'issue.move': ['parent_changed', 'cycle_changed', 'milestone_changed', 'moved', 'assignee_changed'],
  'issue.delete': ['deleted', 'parent_changed'],
  'issue.restore': ['restored', 'parent_changed'],
  'issue.archive': ['archived'],
  'issue.unarchive': ['unarchived'],
  'issue_relation.add': ['relation_added'],
  'issue_relation.remove': ['relation_removed'],
  'comment.create': ['comment_created'],
  'comment.edit': ['comment_edited'],
  'comment.delete': ['comment_deleted'],
  'comment.set_resolved': ['comment_resolved', 'comment_unresolved'],
  'reaction.add': [],
  'reaction.remove': [],
  'label.create': [],
  'label.update': [],
  // Changing the workspace's labels is nothing a person did to one issue: no entry, so no webhook and no new activity
  // for auto-close to count.
  'label.delete': [],
  'label.merge': [],
  'assignment.mark_seen': [],
  'assignment.mark_all_seen': [],
  'saved_view.create': [],
  'saved_view.update': [],
  'saved_view.delete': [],
  'saved_view.set_sharing': [],
  'saved_view.set_display': [],
  'dashboard.create': [],
  'dashboard.rename': [],
  'dashboard.add_chart': [],
  'dashboard.remove_chart': [],
  'dashboard.set_sharing': [],
  'dashboard.delete': [],
  'notification.mark_read': [],
  'notification.mark_unread': [],
  'notification.mark_all_read': [],
  'issue.subscribe': [],
  'issue.unsubscribe': [],
  'notification_preference.set': [],
  'preference.set_group_collapsed': [],
  'issue_template.create': [],
  'issue_template.update': [],
  'issue_template.delete': [],
  'notification.snooze': [],
  'notification.delete': [],
  'notification.delete_all': [],
  'notification.set_archived': [],
  'notification.archive_all': [],
  'issue.set_reminder': [],
  'favorite.add': [],
  'favorite.remove': [],
  'favorite.move': [],
  'user.set_name': [],
  'workspace.rename': [],
  'workspace.leave': ['assignee_changed'],
  'workspace.delete': [],
  'workspace.restore': [],
  'workspace_member.set_role': ['assignee_changed'],
  'workspace_member.remove': ['assignee_changed'],
  'team.create': [],
  // Making a team private can take access away.
  'team.set_access': ['assignee_changed'],
  'team.set_parent': [],
  'team.join': [],
  'team.leave': ['assignee_changed'],
  'team.rename': [],
  'team_member.add': [],
  'team_member.remove': ['assignee_changed'],
  'team.set_cycle_settings': [],
  'team_status.create': [],
  'team_status.update': [],
  'team_status.delete': [],
  'team_status.reorder': [],
  'team.set_estimate_scale': [],
  'team.set_lifecycle_settings': [],
  'team.set_triage': [],
  'team.set_sla_rules': [],
  // Snoozing changes only when a person sees the issue in the queue.
  'issue.snooze': [],
  'issue.mark_duplicate': ['relation_added', 'status_changed'],
  'cycle.rename': [],
  'team.set_cycle_options': [],
  'cycle.set_description': [],
  'cycle.set_dates': [],
  // The unfinished issues of the ended cycle move on, recorded as the cycle job records it.
  'cycle.end': ['cycle_rollover'],
  'project.create': [],
  'project.rename': [],
  'project.set_access': ['assignee_changed'],
  'project.archive': [],
  'project_member.add': [],
  'project_member.remove': ['assignee_changed'],
  'project.set_overview': [],
  'project.unarchive': [],
  'milestone.create': [],
  'milestone.update': [],
  'milestone.delete': ['milestone_changed'],
  'project_update.create': [],
  'project_update.edit': [],
  'project_update.delete': [],
  'initiative.create': [],
  'initiative.update': [],
  'initiative.delete': [],
  'initiative.subscribe': [],
  'initiative.unsubscribe': [],
  'initiative.add_project': [],
  'initiative.remove_project': [],
  'initiative_update.create': [],
  'initiative_update.edit': [],
  'initiative_update.delete': [],
  // Documents keep a version history of their own, not issue Activity.
  'document.create': [],
  'document.set_title': [],
  'document.set_content': [],
  'document.set_appearance': [],
  'document.react': [],
  'document.move': [],
  'document.delete': [],
  'document.restore': [],
  'document.subscribe': [],
  'document.unsubscribe': [],
  'document_template.create': [],
  'document_template.update': [],
  'document_template.delete': [],
  'document_comment.create': [],
  'document_comment.edit': [],
  'document_comment.delete': [],
  'document_comment.set_resolved': [],
  'document_comment.react': [],
  'project_update_comment.create': [],
  'project_update_comment.edit': [],
  'project_update_comment.delete': [],
  'project_update_reaction.add': [],
  'project_update_reaction.remove': [],
} as const satisfies Record<MutationName, readonly ActivityEventKind[]>;

/**
 * Which Activity kinds a background job writes, apart from every mutation. A job is not a mutation, so its kinds are not
 * in `mutationActivityKinds`; the web client still keeps a sentence for each, and a test walks both lists against
 * `activityEventKindSchema`.
 *
 * `cycle_rollover`: the job of #425 moves the issues of an ended cycle to the next one (P3), recorded as the person who
 * last changed the team's cycle settings.
 *
 * The lifecycle job (#697) writes `status_changed` (auto-close) and `archived` (auto-archive), with a `reason`. People
 * write both too, so they are in `mutationActivityKinds` and not here.
 */
export const jobActivityKinds = ['cycle_rollover'] as const satisfies readonly ActivityEventKind[];
