import type { MutationHandlers, MutationName } from '@thrustq/shared';
import type { MutationContext } from '../mutation.js';
import { assignmentMarkAllSeen, assignmentMarkSeen } from './assignment.js';
import { commentCreate, commentDelete, commentEdit, commentSetResolved } from './comment.js';
import {
  cycleEnd,
  cycleRename,
  cycleSetDates,
  cycleSetDescription,
  teamSetCycleOptions,
  teamSetCycleSettings,
} from './cycle.js';
import {
  dashboardAddChart,
  dashboardCreate,
  dashboardDelete,
  dashboardRemoveChart,
  dashboardRename,
  dashboardSetSharing,
} from './dashboard.js';
import {
  documentCreate,
  documentDelete,
  documentMove,
  documentReact,
  documentRestore,
  documentSetAppearance,
  documentSetContent,
  documentSetTitle,
  documentSubscribe,
  documentUnsubscribe,
} from './document.js';
import {
  documentCommentCreate,
  documentCommentDelete,
  documentCommentEdit,
  documentCommentReact,
  documentCommentSetResolved,
} from './document-comment.js';
import { documentTemplateCreate, documentTemplateDelete, documentTemplateUpdate } from './document-template.js';
import { favoriteAdd, favoriteMove, favoriteRemove } from './favorite.js';
import { preferenceSetGroupCollapsed } from './group-collapse.js';
import {
  initiativeAddProject,
  initiativeCreate,
  initiativeDelete,
  initiativeEdit,
  initiativeRemoveProject,
  initiativeSubscribe,
  initiativeUnsubscribe,
  initiativeUpdateCreate,
  initiativeUpdateDelete,
  initiativeUpdateEdit,
} from './initiative.js';
import {
  issueCreate,
  issueMove,
  issueSetAssignee,
  issueSetCycle,
  issueSetDescription,
  issueSetDueDate,
  issueSetEstimate,
  issueSetMilestone,
  issueSetParent,
  issueSetPriority,
  issueSetStatus,
  issueSetTitle,
  issueSnooze,
} from './issue.js';
import { issueAddLabel, issueRemoveLabel } from './issue-label.js';
import { issueArchive, issueDelete, issueRestore, issueUnarchive } from './issue-lifecycle.js';
import { issueMarkDuplicate, issueRelationAdd, issueRelationRemove } from './issue-relation.js';
import { issueTemplateCreate, issueTemplateDelete, issueTemplateUpdate } from './issue-template.js';
import { labelCreate, labelDelete, labelMerge, labelUpdate } from './label.js';
import { milestoneCreate, milestoneDelete, milestoneUpdate } from './milestone.js';
import {
  issueSetReminder,
  issueSubscribe,
  issueUnsubscribe,
  notificationArchiveAll,
  notificationDelete,
  notificationDeleteAll,
  notificationMarkAllRead,
  notificationMarkRead,
  notificationMarkUnread,
  notificationPreferenceSet,
  notificationSetArchived,
  notificationSnooze,
} from './notification.js';
import { projectArchive, projectCreate, projectRename, projectSetAccess, projectUnarchive } from './project.js';
import { projectMemberAdd, projectMemberRemove } from './project-member.js';
import { projectSetOverview } from './project-overview.js';
import { projectUpdateCreate, projectUpdateDelete, projectUpdateEdit } from './project-update.js';
import {
  projectUpdateCommentCreate,
  projectUpdateCommentDelete,
  projectUpdateCommentEdit,
  projectUpdateReactionAdd,
  projectUpdateReactionRemove,
} from './project-update-comment.js';
import { reactionAdd, reactionRemove } from './reaction.js';
import {
  savedViewCreate,
  savedViewDelete,
  savedViewSetDisplay,
  savedViewSetSharing,
  savedViewUpdate,
} from './saved-view.js';
import {
  teamCreate,
  teamJoin,
  teamLeave,
  teamMemberAdd,
  teamMemberRemove,
  teamRename,
  teamSetAccess,
  teamSetEstimateScale,
  teamSetLifecycleSettings,
  teamSetParent,
  teamSetSlaRules,
  teamSetTriage,
} from './team.js';
import { teamStatusCreate, teamStatusDelete, teamStatusReorder, teamStatusUpdate } from './team-status.js';
import { userSetName } from './user.js';
import { workspaceDelete, workspaceRename, workspaceRestore } from './workspace.js';
import { workspaceLeave, workspaceMemberRemove, workspaceMemberSetRole } from './workspace-member.js';

/**
 * Mutations of the registry that have no handler yet. Push answers them `unknown_mutation`, exactly as a server that
 * doesn't know the name would. The issue that implements one removes it here and adds its handler below; the type of
 * `mutationHandlers` then requires the handler, and `handlers.spec.ts` checks that the two lists cover the registry.
 */
export const notImplementedMutations = [] as const satisfies readonly MutationName[];

type NotImplemented = (typeof notImplementedMutations)[number];

/** One handler per registered mutation that isn't listed above: a missing one is a type error. */
export const mutationHandlers: Omit<MutationHandlers<MutationContext>, NotImplemented> = {
  'assignment.mark_seen': assignmentMarkSeen,
  'assignment.mark_all_seen': assignmentMarkAllSeen,
  'issue.create': issueCreate,
  'issue.set_title': issueSetTitle,
  'issue.set_description': issueSetDescription,
  'issue.set_status': issueSetStatus,
  'issue.set_priority': issueSetPriority,
  'issue.set_assignee': issueSetAssignee,
  'issue.set_due_date': issueSetDueDate,
  'issue.set_parent': issueSetParent,
  'issue.set_cycle': issueSetCycle,
  'issue.set_milestone': issueSetMilestone,
  'issue.set_estimate': issueSetEstimate,
  'issue.snooze': issueSnooze,
  'issue.mark_duplicate': issueMarkDuplicate,
  'issue.move': issueMove,
  'issue.delete': issueDelete,
  'issue.restore': issueRestore,
  'issue.archive': issueArchive,
  'issue.unarchive': issueUnarchive,
  'issue.add_label': issueAddLabel,
  'issue.remove_label': issueRemoveLabel,
  'issue_relation.add': issueRelationAdd,
  'issue_relation.remove': issueRelationRemove,
  'comment.create': commentCreate,
  'comment.edit': commentEdit,
  'comment.delete': commentDelete,
  'comment.set_resolved': commentSetResolved,
  'reaction.add': reactionAdd,
  'reaction.remove': reactionRemove,
  'label.create': labelCreate,
  'label.update': labelUpdate,
  'label.delete': labelDelete,
  'label.merge': labelMerge,
  'saved_view.create': savedViewCreate,
  'saved_view.update': savedViewUpdate,
  'saved_view.delete': savedViewDelete,
  'saved_view.set_sharing': savedViewSetSharing,
  'saved_view.set_display': savedViewSetDisplay,
  'dashboard.create': dashboardCreate,
  'dashboard.rename': dashboardRename,
  'dashboard.add_chart': dashboardAddChart,
  'dashboard.remove_chart': dashboardRemoveChart,
  'dashboard.set_sharing': dashboardSetSharing,
  'dashboard.delete': dashboardDelete,
  'notification.mark_read': notificationMarkRead,
  'notification.mark_unread': notificationMarkUnread,
  'notification.mark_all_read': notificationMarkAllRead,
  'notification.snooze': notificationSnooze,
  'notification.delete': notificationDelete,
  'notification.delete_all': notificationDeleteAll,
  'notification.set_archived': notificationSetArchived,
  'notification.archive_all': notificationArchiveAll,
  'issue.set_reminder': issueSetReminder,
  'issue.subscribe': issueSubscribe,
  'issue.unsubscribe': issueUnsubscribe,
  'notification_preference.set': notificationPreferenceSet,
  'preference.set_group_collapsed': preferenceSetGroupCollapsed,
  'favorite.add': favoriteAdd,
  'favorite.remove': favoriteRemove,
  'favorite.move': favoriteMove,
  'document.create': documentCreate,
  'document.subscribe': documentSubscribe,
  'document.unsubscribe': documentUnsubscribe,
  'document_template.create': documentTemplateCreate,
  'document_template.update': documentTemplateUpdate,
  'document_template.delete': documentTemplateDelete,
  'document.set_title': documentSetTitle,
  'document.set_content': documentSetContent,
  'document.set_appearance': documentSetAppearance,
  'document.react': documentReact,
  'document.move': documentMove,
  'document.delete': documentDelete,
  'document.restore': documentRestore,
  'document_comment.create': documentCommentCreate,
  'document_comment.edit': documentCommentEdit,
  'document_comment.delete': documentCommentDelete,
  'document_comment.set_resolved': documentCommentSetResolved,
  'document_comment.react': documentCommentReact,
  'project.create': projectCreate,
  'project.rename': projectRename,
  'project.set_access': projectSetAccess,
  'project.archive': projectArchive,
  'project_member.add': projectMemberAdd,
  'project_member.remove': projectMemberRemove,
  'user.set_name': userSetName,
  'workspace.rename': workspaceRename,
  'workspace.leave': workspaceLeave,
  'workspace.delete': workspaceDelete,
  'workspace.restore': workspaceRestore,
  'workspace_member.set_role': workspaceMemberSetRole,
  'workspace_member.remove': workspaceMemberRemove,
  'team.create': teamCreate,
  'team.set_access': teamSetAccess,
  'team.set_parent': teamSetParent,
  'team.join': teamJoin,
  'team.leave': teamLeave,
  'team.rename': teamRename,
  'team_member.add': teamMemberAdd,
  'team_member.remove': teamMemberRemove,
  'team.set_cycle_settings': teamSetCycleSettings,
  'team_status.create': teamStatusCreate,
  'team_status.update': teamStatusUpdate,
  'team_status.delete': teamStatusDelete,
  'team_status.reorder': teamStatusReorder,
  'team.set_estimate_scale': teamSetEstimateScale,
  'team.set_triage': teamSetTriage,
  'team.set_sla_rules': teamSetSlaRules,
  'team.set_lifecycle_settings': teamSetLifecycleSettings,
  'cycle.rename': cycleRename,
  'team.set_cycle_options': teamSetCycleOptions,
  'cycle.set_description': cycleSetDescription,
  'cycle.set_dates': cycleSetDates,
  'cycle.end': cycleEnd,
  'project.set_overview': projectSetOverview,
  'project.unarchive': projectUnarchive,
  'milestone.create': milestoneCreate,
  'milestone.update': milestoneUpdate,
  'milestone.delete': milestoneDelete,
  'project_update.create': projectUpdateCreate,
  'project_update.edit': projectUpdateEdit,
  'project_update.delete': projectUpdateDelete,
  'initiative.create': initiativeCreate,
  'initiative.update': initiativeEdit,
  'initiative.delete': initiativeDelete,
  'initiative.subscribe': initiativeSubscribe,
  'initiative.unsubscribe': initiativeUnsubscribe,
  'initiative.add_project': initiativeAddProject,
  'initiative.remove_project': initiativeRemoveProject,
  'initiative_update.create': initiativeUpdateCreate,
  'initiative_update.edit': initiativeUpdateEdit,
  'initiative_update.delete': initiativeUpdateDelete,
  'project_update_comment.create': projectUpdateCommentCreate,
  'project_update_comment.edit': projectUpdateCommentEdit,
  'project_update_comment.delete': projectUpdateCommentDelete,
  'project_update_reaction.add': projectUpdateReactionAdd,
  'project_update_reaction.remove': projectUpdateReactionRemove,
  'issue_template.create': issueTemplateCreate,
  'issue_template.update': issueTemplateUpdate,
  'issue_template.delete': issueTemplateDelete,
};
