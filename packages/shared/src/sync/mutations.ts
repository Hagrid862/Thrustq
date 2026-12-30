// Every named mutation of protocol version 1: arguments, result and the online-only flag
// (sync-protocol.md#arguments-and-results, data-model.md#named-mutations).
import { z } from 'zod';
import { ATTACHMENT_COPIES_MAX } from '../attachment.js';
import {
  CYCLE_MAX_DAYS,
  cycleCooldownWeeksSchema,
  cycleLengthWeeksSchema,
  cycleStartWeekdaySchema,
  daysBetween,
} from '../cycle.js';
import { dashboardChartSchema, dashboardChartsSchema } from '../dashboard.js';
import { displayOptionsSchema } from '../display-options.js';
import { estimateScaleSchema, estimateSchema } from '../estimate.js';
import { favoriteTargetSchema, moveFavoriteSchema } from '../favorite.js';
import { setGroupCollapsedSchema } from '../group-collapse.js';
import { initiativeStatusSchema } from '../initiative.js';
import { labelColorSchema } from '../issue.js';
import { issuePrioritySchema } from '../issue-priority.js';
import { issueRelationTypeSchema } from '../issue-relation.js';
import { issueStatusSchema, workflowStatusSchema } from '../issue-status.js';
import { createIssueTemplateSchema, updateIssueTemplateSchema } from '../issue-template.js';
import { lifecycleMonthsSchema } from '../lifecycle.js';
import { notificationTypeSchema } from '../notification.js';
import { personNameSchema, projectPrefixSchema, teamAccessSchema, workspaceRoleSchema } from '../organization.js';
import { projectHealthSchema, projectIconSchema, projectStatusSchema } from '../project.js';
import { emojiSchema } from '../reaction.js';
import { slaHoursSchema } from '../sla.js';
import { teamStatusNameSchema } from '../team-status.js';
import { createMutationRegistry, defineMutation } from './registry.js';
import { savedViewFiltersSchema } from './rows.js';
import {
  bodySchema,
  dateSchema,
  labelDescriptionSchema,
  savedViewLayoutSchema,
  syncNameSchema,
  textSchema,
  timestampSchema,
  titleSchema,
  uniqueList,
  uuid7Schema,
  uuidSchema,
} from './types.js';

const empty = z.object({});
const issueNumber = z.object({ number: z.int().positive() });
/**
 * `estimate_dropped`: the create's estimate was no longer on the team's scale, so the issue was made without it.
 * `milestone_dropped`: its milestone was deleted, or is not one of the project's, so the issue has none.
 */
const createdIssue = issueNumber.extend({
  estimate_dropped: z.literal(true).optional(),
  milestone_dropped: z.literal(true).optional(),
});
const memberIds = uniqueList(uuidSchema, 500);

const issueField = <Shape extends z.ZodRawShape>(shape: Shape) => z.strictObject({ issue_id: uuidSchema, ...shape });

// Issues, comments, labels, markers: any member who can see the project.

export const issueCreate = defineMutation({
  name: 'issue.create',
  args: z.strictObject({
    id: uuid7Schema,
    project_id: uuidSchema,
    title: titleSchema,
    description: textSchema.optional(),
    status: issueStatusSchema.optional(),
    /** A status of the project's team; its category wins over `status`. One that is gone falls back to `status`. */
    status_id: uuidSchema.optional(),
    priority: issuePrioritySchema.optional(),
    assignee_id: uuidSchema.nullable().optional(),
    label_ids: uniqueList(uuidSchema).optional(),
    due_date: dateSchema.nullable().optional(),
    parent_id: uuidSchema.nullable().optional(),
    cycle_id: uuidSchema.nullable().optional(),
    estimate: estimateSchema.nullable().optional(),
    /**
     * A duplicate's files (#776): the ids `description` links to, each to become a file of this issue with the bytes of
     * `source_id`. A file the sender may not read keeps the link to the source.
     */
    attachment_copies: z
      .array(z.strictObject({ id: uuidSchema, source_id: uuidSchema }))
      .max(ATTACHMENT_COPIES_MAX)
      .optional(),
    /** A milestone of the project. One that is gone is left out, and the result says so. */
    milestone_id: uuidSchema.nullable().optional(),
    /** When the issue was first written, for an import (#776). A time still to come is read as now. */
    created_at: z.iso.datetime().optional(),
    /** `false` for a text nobody is writing now (an import, a schedule): the IDs in it relate nothing (#776). */
    references: z.boolean().optional(),
  }),
  result: createdIssue,
  online: false,
});

export const issueSetTitle = defineMutation({
  name: 'issue.set_title',
  args: issueField({ title: titleSchema }),
  result: empty,
  online: false,
});

export const issueSetDescription = defineMutation({
  name: 'issue.set_description',
  args: issueField({ description: textSchema, base_version: z.int().nonnegative() }),
  result: z.object({ description_version: z.int().nonnegative() }),
  online: false,
});

export const issueSetStatus = defineMutation({
  name: 'issue.set_status',
  // `status_id` (#714) names a status of the issue's team, and its category wins over `status`. One the team no
  // longer has falls back to `status`, so a change made offline still applies.
  args: issueField({ status: issueStatusSchema, status_id: uuidSchema.optional() }),
  result: empty,
  online: false,
});

export const issueSetPriority = defineMutation({
  name: 'issue.set_priority',
  args: issueField({ priority: issuePrioritySchema }),
  result: empty,
  online: false,
});

export const issueSetAssignee = defineMutation({
  name: 'issue.set_assignee',
  args: issueField({ assignee_id: uuidSchema.nullable() }),
  result: empty,
  online: false,
});

export const issueAddLabel = defineMutation({
  name: 'issue.add_label',
  args: issueField({ label_id: uuidSchema }),
  result: empty,
  online: false,
});

export const issueRemoveLabel = defineMutation({
  name: 'issue.remove_label',
  args: issueField({ label_id: uuidSchema }),
  result: empty,
  online: false,
});

export const issueSetDueDate = defineMutation({
  name: 'issue.set_due_date',
  args: issueField({ due_date: dateSchema.nullable() }),
  result: empty,
  online: false,
});

/** A value of the team's estimate scale, or `null` to take the estimate away. */
export const issueSetEstimate = defineMutation({
  name: 'issue.set_estimate',
  args: issueField({ estimate: estimateSchema.nullable() }),
  result: empty,
  online: false,
});

/** Takes an issue in triage out of the queue until `until`; `null` brings it back. An issue not in triage is left. */
export const issueSnooze = defineMutation({
  name: 'issue.snooze',
  args: issueField({ until: timestampSchema.nullable() }),
  result: empty,
  online: false,
});

/** Marks the issue as a duplicate of another: the `duplicate_of` relation and the Duplicate status in one. */
export const issueMarkDuplicate = defineMutation({
  name: 'issue.mark_duplicate',
  args: issueField({ duplicate_of_id: uuidSchema }).refine((args) => args.issue_id !== args.duplicate_of_id, {
    message: 'An issue is not a duplicate of itself',
    path: ['duplicate_of_id'],
  }),
  result: empty,
  online: false,
});

export const issueSetParent = defineMutation({
  name: 'issue.set_parent',
  args: issueField({ parent_id: uuidSchema.nullable() }),
  result: empty,
  online: false,
});

/** A cycle of the team that owns the issue's project, or `null` to take the issue out of its cycle (P2). */
export const issueSetCycle = defineMutation({
  name: 'issue.set_cycle',
  args: issueField({ cycle_id: uuidSchema.nullable() }),
  result: empty,
  online: false,
});

/** A milestone of the issue's project, or `null` to take the issue out of its milestone. */
export const issueSetMilestone = defineMutation({
  name: 'issue.set_milestone',
  args: issueField({ milestone_id: uuidSchema.nullable() }),
  result: empty,
  online: false,
});

/** The result is the number in the new project. */
export const issueMove = defineMutation({
  name: 'issue.move',
  args: issueField({ project_id: uuidSchema }),
  result: issueNumber,
  online: true,
});

/**
 * Moves an issue to the trash. It leaves every list, search and local copy; it can be restored for 30 days and is then
 * removed for good. Its sub-issues stay, as top-level issues until it is restored.
 */
export const issueDelete = defineMutation({
  name: 'issue.delete',
  args: issueField({}),
  result: empty,
  online: false,
});

/** Takes an issue out of the trash. Online: the trash is read from the server, not from the local copy. */
export const issueRestore = defineMutation({
  name: 'issue.restore',
  args: issueField({}),
  result: empty,
  online: true,
});

/** Puts an issue away: it stays readable but leaves the lists and boards. */
export const issueArchive = defineMutation({
  name: 'issue.archive',
  args: issueField({}),
  result: empty,
  online: false,
});

export const issueUnarchive = defineMutation({
  name: 'issue.unarchive',
  args: issueField({}),
  result: empty,
  online: false,
});

/**
 * A relation between two issues (P15). `issue_id` blocks, or is a duplicate of, `related_issue_id`; for `related` the
 * order does not matter. Needs both issues visible; an issue is not related to itself. The row's id is the server's.
 */
const relationArgs = z
  .strictObject({ issue_id: uuidSchema, related_issue_id: uuidSchema, type: issueRelationTypeSchema })
  .refine((args) => args.issue_id !== args.related_issue_id, {
    message: 'An issue is not related to itself',
    path: ['related_issue_id'],
  });

export const issueRelationAdd = defineMutation({
  name: 'issue_relation.add',
  args: relationArgs,
  result: empty,
  online: false,
});

export const issueRelationRemove = defineMutation({
  name: 'issue_relation.remove',
  args: relationArgs,
  result: empty,
  online: false,
});

export const commentCreate = defineMutation({
  name: 'comment.create',
  args: z.strictObject({
    id: uuid7Schema,
    issue_id: uuidSchema,
    body: bodySchema,
    /** The first comment of the thread this one replies in (#695): threads are one level deep. */
    parent_id: uuidSchema.nullable().optional(),
    /** `false` for an imported comment: the IDs in it relate nothing (#776). */
    references: z.boolean().optional(),
  }),
  result: empty,
  online: false,
});

export const commentEdit = defineMutation({
  name: 'comment.edit',
  args: z.strictObject({ comment_id: uuidSchema, body: bodySchema }),
  result: empty,
  online: false,
});

export const commentDelete = defineMutation({
  name: 'comment.delete',
  args: z.strictObject({ comment_id: uuidSchema }),
  result: empty,
  online: false,
});

/** Resolves or reopens a thread (#695): any member who sees the issue, on the first comment of the thread. */
export const commentSetResolved = defineMutation({
  name: 'comment.set_resolved',
  args: z.strictObject({ comment_id: uuidSchema, resolved: z.boolean() }),
  result: empty,
  online: false,
});

/** One person's emoji on a comment, or, without `comment_id`, on the issue's description (#695). */
const reactionTarget = { comment_id: uuidSchema.nullable().optional(), emoji: emojiSchema };

export const reactionAdd = defineMutation({
  name: 'reaction.add',
  args: z.strictObject({ id: uuid7Schema, issue_id: uuidSchema, ...reactionTarget }),
  result: empty,
  online: false,
});

export const reactionRemove = defineMutation({
  name: 'reaction.remove',
  args: issueField(reactionTarget),
  result: empty,
  online: false,
});

/** `is_group` makes a group of labels instead of a label; `parent_id` puts the label in one. A group is in none. */
export const labelCreate = defineMutation({
  name: 'label.create',
  args: z
    .strictObject({
      id: uuid7Schema,
      name: syncNameSchema,
      color: labelColorSchema,
      description: labelDescriptionSchema.optional(),
      parent_id: uuidSchema.nullable().optional(),
      is_group: z.boolean().optional(),
    })
    .refine((args) => !args.is_group || !args.parent_id, { message: 'A group is in no group', path: ['parent_id'] }),
  result: empty,
  online: true,
});

/** A key left out keeps its value; `parent_id: null` takes the label out of its group. */
export const labelUpdate = defineMutation({
  name: 'label.update',
  args: z
    .strictObject({
      label_id: uuidSchema,
      name: syncNameSchema.optional(),
      color: labelColorSchema.optional(),
      description: labelDescriptionSchema.optional(),
      parent_id: uuidSchema.nullable().optional(),
    })
    .refine((args) => Object.keys(args).length > 1, {
      message: 'Needs at least one of name, color, description, parent_id',
    }),
  result: empty,
  online: true,
});

/** Takes the label off every issue and removes it. The labels of a deleted group stay, in no group. Owners only. */
export const labelDelete = defineMutation({
  name: 'label.delete',
  args: z.strictObject({ label_id: uuidSchema }),
  result: empty,
  online: true,
});

/** Puts `into_label_id` on every issue that has `label_id`, then removes `label_id`. Owners only. */
export const labelMerge = defineMutation({
  name: 'label.merge',
  args: z.strictObject({ label_id: uuidSchema, into_label_id: uuidSchema }),
  result: empty,
  online: true,
});

export const assignmentMarkSeen = defineMutation({
  name: 'assignment.mark_seen',
  args: issueField({}),
  result: empty,
  online: false,
});

export const assignmentMarkAllSeen = defineMutation({
  name: 'assignment.mark_all_seen',
  args: z.strictObject({}),
  result: empty,
  online: false,
});

// Notifications (P7 to P11): the person's own rows only. The notifications themselves are made by the server.

export const notificationMarkRead = defineMutation({
  name: 'notification.mark_read',
  args: z.strictObject({ notification_id: uuidSchema }),
  result: empty,
  online: false,
});

export const notificationMarkUnread = defineMutation({
  name: 'notification.mark_unread',
  args: z.strictObject({ notification_id: uuidSchema }),
  result: empty,
  online: false,
});

/** Every unread notification of the person in the workspace. */
export const notificationMarkAllRead = defineMutation({
  name: 'notification.mark_all_read',
  args: z.strictObject({}),
  result: empty,
  online: false,
});

/**
 * Hides a notification until `until`, after which it is back in the Inbox, unread. `until: null` brings it back now
 * (#704).
 */
export const notificationSnooze = defineMutation({
  name: 'notification.snooze',
  args: z.strictObject({ notification_id: uuidSchema, until: timestampSchema.nullable() }),
  result: empty,
  online: false,
});

/** Removes one notification of the person. One that is gone already is a no-op (#704). */
export const notificationDelete = defineMutation({
  name: 'notification.delete',
  args: z.strictObject({ notification_id: uuidSchema }),
  result: empty,
  online: false,
});

/**
 * Removes the notifications the Inbox shows that are not newer than `before` (the newest one the person saw, so a
 * queued "delete all" never takes one they have not seen), all of them or only the read ones (#704).
 */
export const notificationDeleteAll = defineMutation({
  name: 'notification.delete_all',
  args: z.strictObject({ read_only: z.boolean(), before: timestampSchema }),
  result: empty,
  online: false,
});

/**
 * Puts one notification of the person in the archive, or takes it back. An archived one is read and leaves the Inbox;
 * taken back it stays read.
 */
export const notificationSetArchived = defineMutation({
  name: 'notification.set_archived',
  args: z.strictObject({ notification_id: uuidSchema, archived: z.boolean() }),
  result: empty,
  online: false,
});

/**
 * Archives the notifications the Inbox shows that are not newer than `before` (the newest one the person saw, as
 * `notification.delete_all`), all of them or only the read ones.
 */
export const notificationArchiveAll = defineMutation({
  name: 'notification.archive_all',
  args: z.strictObject({ read_only: z.boolean(), before: timestampSchema }),
  result: empty,
  online: false,
});

/** Asks for a notification about an issue at `remind_at`, one per person and issue. `null` removes it (#704). */
export const issueSetReminder = defineMutation({
  name: 'issue.set_reminder',
  args: issueField({ remind_at: timestampSchema.nullable() }),
  result: empty,
  online: false,
});

/** A manual subscribe: the person hears about the issue, whatever the automatic rules say. */
export const issueSubscribe = defineMutation({
  name: 'issue.subscribe',
  args: issueField({}),
  result: empty,
  online: false,
});

/** A manual unsubscribe: it wins over every automatic subscription. */
export const issueUnsubscribe = defineMutation({
  name: 'issue.unsubscribe',
  args: issueField({}),
  result: empty,
  online: false,
});

/** Sets the in-app and the email switch of one type; a switch left out keeps its value (the default of P11 when there is no row). */
export const notificationPreferenceSet = defineMutation({
  name: 'notification_preference.set',
  args: z
    .strictObject({ type: notificationTypeSchema, in_app: z.boolean().optional(), email: z.boolean().optional() })
    .refine((args) => args.in_app !== undefined || args.email !== undefined, {
      message: 'Needs at least one of in_app, email',
    }),
  result: empty,
  online: false,
});

/** Closes or opens one status group of the issue lists, for the person's account (#449, group-collapse-state.md). */
export const preferenceSetGroupCollapsed = defineMutation({
  name: 'preference.set_group_collapsed',
  args: setGroupCollapsedSchema,
  result: empty,
  online: false,
});

/** Adds an issue, project, saved view or cycle the person sees to the end of their favorites (#699). */
export const favoriteAdd = defineMutation({
  name: 'favorite.add',
  args: favoriteTargetSchema,
  result: empty,
  online: false,
});

export const favoriteRemove = defineMutation({
  name: 'favorite.remove',
  args: favoriteTargetSchema,
  result: empty,
  online: false,
});

/** Moves one of the person's favorites before another one, or to the end. */
export const favoriteMove = defineMutation({
  name: 'favorite.move',
  args: moveFavoriteSchema,
  result: empty,
  online: false,
});

/**
 * The person's own display name. The person is the push's, never an argument. Online, like the other renames. The new
 * name reaches everyone who shares a workspace with them, and those of a workspace they left.
 */
export const userSetName = defineMutation({
  name: 'user.set_name',
  args: z.strictObject({ name: personNameSchema }),
  result: empty,
  online: true,
});

// Saved views: the person who owns them.

const savedViewBase = {
  id: uuid7Schema,
  name: syncNameSchema,
  filters: savedViewFiltersSchema,
  layout: savedViewLayoutSchema,
};

/** `project_id` exactly when `scope` is `project`, `team_id` exactly when it is `team`. */
export const savedViewCreate = defineMutation({
  name: 'saved_view.create',
  args: z.discriminatedUnion('scope', [
    z.strictObject({ ...savedViewBase, scope: z.literal('project'), project_id: uuidSchema }),
    z.strictObject({ ...savedViewBase, scope: z.literal('team'), team_id: uuidSchema }),
    z.strictObject({ ...savedViewBase, scope: z.literal('my_issues') }),
  ]),
  result: empty,
  online: false,
});

export const savedViewUpdate = defineMutation({
  name: 'saved_view.update',
  args: z
    .strictObject({
      saved_view_id: uuidSchema,
      name: syncNameSchema.optional(),
      filters: savedViewFiltersSchema.optional(),
      layout: savedViewLayoutSchema.optional(),
    })
    .refine((args) => args.name !== undefined || args.filters !== undefined || args.layout !== undefined, {
      message: 'Needs at least one of name, filters, layout',
    }),
  result: empty,
  online: false,
});

export const savedViewDelete = defineMutation({
  name: 'saved_view.delete',
  args: z.strictObject({ saved_view_id: uuidSchema }),
  result: empty,
  online: false,
});

/**
 * How a saved view groups, orders and shows its issues (#694); `null` is the default. Its own mutation, not a key of
 * create and update: a server before it answers `unknown_mutation` and refuses the rest of the queue nothing
 * (sync-protocol.md, Versioning). Creator only.
 */
export const savedViewSetDisplay = defineMutation({
  name: 'saved_view.set_display',
  args: z.strictObject({ saved_view_id: uuidSchema, display: displayOptionsSchema.nullable() }),
  result: empty,
  online: false,
});

/**
 * Shares a saved view with a team, or makes it personal again (`team_id: null`). P5, #444. The team is the view's own
 * team, or the team of its project: the server refuses another. Creator only.
 */
export const savedViewSetSharing = defineMutation({
  name: 'saved_view.set_sharing',
  args: z.strictObject({ saved_view_id: uuidSchema, team_id: uuidSchema.nullable() }),
  result: empty,
  online: false,
});

// Dashboards of Insights (#777): the person who made one changes it. Offline, as saved views.

export const dashboardCreate = defineMutation({
  name: 'dashboard.create',
  args: z.strictObject({ id: uuid7Schema, name: syncNameSchema, charts: dashboardChartsSchema }),
  result: empty,
  online: false,
});

export const dashboardRename = defineMutation({
  name: 'dashboard.rename',
  args: z.strictObject({ dashboard_id: uuidSchema, name: syncNameSchema }),
  result: empty,
  online: false,
});

/** One chart at a time, so two devices adding charts both keep theirs. */
export const dashboardAddChart = defineMutation({
  name: 'dashboard.add_chart',
  args: z.strictObject({ dashboard_id: uuidSchema, chart: dashboardChartSchema }),
  result: empty,
  online: false,
});

export const dashboardRemoveChart = defineMutation({
  name: 'dashboard.remove_chart',
  args: z.strictObject({ dashboard_id: uuidSchema, chart: dashboardChartSchema }),
  result: empty,
  online: false,
});

/** Shares a dashboard with a team the person sees, or makes it personal again (`team_id: null`). */
export const dashboardSetSharing = defineMutation({
  name: 'dashboard.set_sharing',
  args: z.strictObject({ dashboard_id: uuidSchema, team_id: uuidSchema.nullable() }),
  result: empty,
  online: false,
});

export const dashboardDelete = defineMutation({
  name: 'dashboard.delete',
  args: z.strictObject({ dashboard_id: uuidSchema }),
  result: empty,
  online: false,
});

// Workspace, teams, projects, members: owners and admins (docs/architecture/permissions.md), all online.

/** The workspace is the push's `workspace_id`. */
export const workspaceRename = defineMutation({
  name: 'workspace.rename',
  args: z.strictObject({ name: syncNameSchema }),
  result: empty,
  online: true,
});

/**
 * The person leaves the push's workspace (#700). Any member, but not the only owner (`last_owner`). What it does is
 * what `workspace_member.remove` does to the person removed.
 */
export const workspaceLeave = defineMutation({
  name: 'workspace.leave',
  args: z.strictObject({}),
  result: empty,
  online: true,
});

/**
 * Schedules the workspace for deletion, `WORKSPACE_DELETION_GRACE_DAYS` from now (#700). Owners only. `name` is the
 * workspace's name as the person typed it: the server refuses another (`validation_failed`).
 */
export const workspaceDelete = defineMutation({
  name: 'workspace.delete',
  args: z.strictObject({ name: z.string().max(200) }),
  result: empty,
  online: true,
});

/** Takes a scheduled deletion back (#700). Owners only. */
export const workspaceRestore = defineMutation({
  name: 'workspace.restore',
  args: z.strictObject({}),
  result: empty,
  online: true,
});

export const workspaceMemberSetRole = defineMutation({
  name: 'workspace_member.set_role',
  args: z.strictObject({ user_id: uuidSchema, role: workspaceRoleSchema }),
  result: empty,
  online: true,
});

export const workspaceMemberRemove = defineMutation({
  name: 'workspace_member.remove',
  args: z.strictObject({ user_id: uuidSchema }),
  result: empty,
  online: true,
});

/** Creates the team's Triage project ("Triage", public) in the same transaction. */
export const teamCreate = defineMutation({
  name: 'team.create',
  args: z.strictObject({
    id: uuid7Schema,
    name: syncNameSchema,
    default_project: z.strictObject({ id: uuid7Schema, prefix: projectPrefixSchema }),
    member_ids: memberIds,
    /** Left out: `private`. */
    access: teamAccessSchema.optional(),
    /** Makes the new team a sub-team of this one. */
    parent_id: uuidSchema.nullable().optional(),
  }),
  result: empty,
  online: true,
});

/** Opens a team to the whole workspace, or closes it to its members (#715). */
export const teamSetAccess = defineMutation({
  name: 'team.set_access',
  args: z.strictObject({ team_id: uuidSchema, access: teamAccessSchema }),
  result: empty,
  online: true,
});

/** Makes a team a sub-team of `parent_id`, or a top-level team again with `null`. One level only. */
export const teamSetParent = defineMutation({
  name: 'team.set_parent',
  args: z.strictObject({ team_id: uuidSchema, parent_id: uuidSchema.nullable() }),
  result: empty,
  online: true,
});

/** The person joins a team they can see. */
export const teamJoin = defineMutation({
  name: 'team.join',
  args: z.strictObject({ team_id: uuidSchema }),
  result: empty,
  online: true,
});

/** The person leaves a team, and its sub-teams. */
export const teamLeave = defineMutation({
  name: 'team.leave',
  args: z.strictObject({ team_id: uuidSchema }),
  result: empty,
  online: true,
});

export const teamRename = defineMutation({
  name: 'team.rename',
  args: z.strictObject({ team_id: uuidSchema, name: syncNameSchema }),
  result: empty,
  online: true,
});

/** Which estimates the team's issues take; `none` turns them off. Estimates already set stay. */
export const teamSetEstimateScale = defineMutation({
  name: 'team.set_estimate_scale',
  args: z.strictObject({ team_id: uuidSchema, scale: estimateScaleSchema }),
  result: empty,
  online: true,
});

/** Turns the team's triage queue on or off. Issues already in triage stay there. */
export const teamSetTriage = defineMutation({
  name: 'team.set_triage',
  args: z.strictObject({ team_id: uuidSchema, enabled: z.boolean() }),
  result: empty,
  online: true,
});

/** The team's SLA rules, hours by priority, `null` for none. A key left out keeps its value. */
export const teamSetSlaRules = defineMutation({
  name: 'team.set_sla_rules',
  args: z
    .strictObject({
      team_id: uuidSchema,
      urgent: slaHoursSchema.nullable().optional(),
      high: slaHoursSchema.nullable().optional(),
      medium: slaHoursSchema.nullable().optional(),
      low: slaHoursSchema.nullable().optional(),
    })
    .refine((args) => [args.urgent, args.high, args.medium, args.low].some((hours) => hours !== undefined), {
      message: 'Needs at least one of urgent, high, medium, low',
    }),
  result: empty,
  online: true,
});

export const teamMemberAdd = defineMutation({
  name: 'team_member.add',
  args: z.strictObject({ team_id: uuidSchema, user_id: uuidSchema }),
  result: empty,
  online: true,
});

export const teamMemberRemove = defineMutation({
  name: 'team_member.remove',
  args: z.strictObject({ team_id: uuidSchema, user_id: uuidSchema }),
  result: empty,
  online: true,
});

// Statuses (docs/product/statuses.md): owners only, online. An issue gets one with `issue.set_status`.

export const teamStatusCreate = defineMutation({
  name: 'team_status.create',
  args: z.strictObject({
    id: uuid7Schema,
    team_id: uuidSchema,
    category: workflowStatusSchema,
    name: teamStatusNameSchema,
    color: labelColorSchema.nullable().optional(),
  }),
  result: empty,
  online: true,
});

/** A key left out keeps its value. The category never changes. */
export const teamStatusUpdate = defineMutation({
  name: 'team_status.update',
  args: z
    .strictObject({
      id: uuidSchema,
      name: teamStatusNameSchema.optional(),
      color: labelColorSchema.nullable().optional(),
    })
    .refine((args) => args.name !== undefined || args.color !== undefined, {
      message: 'Needs at least one of name, color',
    }),
  result: empty,
  online: true,
});

/** Its issues move to `move_to_id`, a status of the same category, or else to the category's first one left. */
export const teamStatusDelete = defineMutation({
  name: 'team_status.delete',
  args: z.strictObject({ id: uuidSchema, move_to_id: uuidSchema.optional() }),
  result: empty,
  online: true,
});

/** The order of one category's statuses. One left out of `ids` (added meanwhile) goes after them. */
export const teamStatusReorder = defineMutation({
  name: 'team_status.reorder',
  args: z.strictObject({ team_id: uuidSchema, category: issueStatusSchema, ids: uniqueList(uuidSchema) }),
  result: empty,
  online: true,
});

// Cycles (docs/product/cycles.md): owners only, online. Issues join cycles with `issue.set_cycle`, any member who can see the issue, offline.

/**
 * Turns cycles on or off for a team and sets their length and start day. A key left out keeps its value. Turning on
 * creates the current cycle and the next two; a new length or start day applies from the next cycle that has not
 * started, except on a day between two cycles, where the planned ones keep their dates and only missing upcoming ones
 * are added; turning off removes upcoming cycles that have no issues.
 */
export const teamSetCycleSettings = defineMutation({
  name: 'team.set_cycle_settings',
  args: z
    .strictObject({
      team_id: uuidSchema,
      cycles_enabled: z.boolean().optional(),
      cycle_length_weeks: cycleLengthWeeksSchema.optional(),
      cycle_start_weekday: cycleStartWeekdaySchema.optional(),
    })
    .refine(
      (args) =>
        args.cycles_enabled !== undefined ||
        args.cycle_length_weeks !== undefined ||
        args.cycle_start_weekday !== undefined,
      { message: 'Needs at least one of cycles_enabled, cycle_length_weeks, cycle_start_weekday' },
    ),
  result: empty,
  online: true,
});

/**
 * The team's automations, both off (`null`) until an owner turns them on: close open issues, and archive closed ones,
 * after so many months without activity. A key left out keeps its value.
 */
export const teamSetLifecycleSettings = defineMutation({
  name: 'team.set_lifecycle_settings',
  args: z
    .strictObject({
      team_id: uuidSchema,
      auto_close_months: lifecycleMonthsSchema.nullable().optional(),
      auto_archive_months: lifecycleMonthsSchema.nullable().optional(),
    })
    .refine((args) => args.auto_close_months !== undefined || args.auto_archive_months !== undefined, {
      message: 'Needs at least one of auto_close_months, auto_archive_months',
    }),
  result: empty,
  online: true,
});

/** `name: null` removes the name: the cycle is then just "Cycle {number}". */
export const cycleRename = defineMutation({
  name: 'cycle.rename',
  args: z.strictObject({ cycle_id: uuidSchema, name: syncNameSchema.nullable() }),
  result: empty,
  online: true,
});

/**
 * The rest of a team's cycle settings, apart from `team.set_cycle_settings` so that a server from before them answers
 * `unknown_mutation` and not a refused push. A key left out keeps its value. `cooldown_weeks`: the break after each
 * cycle, applied like a new length. `auto_add`: an issue that gets an active status joins the running cycle.
 */
export const teamSetCycleOptions = defineMutation({
  name: 'team.set_cycle_options',
  args: z
    .strictObject({
      team_id: uuidSchema,
      cooldown_weeks: cycleCooldownWeeksSchema.optional(),
      auto_add: z.boolean().optional(),
    })
    .refine((args) => args.cooldown_weeks !== undefined || args.auto_add !== undefined, {
      message: 'Needs at least one of cooldown_weeks, auto_add',
    }),
  result: empty,
  online: true,
});

export const cycleSetDescription = defineMutation({
  name: 'cycle.set_description',
  args: z.strictObject({ cycle_id: uuidSchema, description: textSchema }),
  result: empty,
  online: true,
});

/** The dates of a cycle that has not started, both days included. The cycles after it move along. */
export const cycleSetDates = defineMutation({
  name: 'cycle.set_dates',
  args: z
    .strictObject({ cycle_id: uuidSchema, starts_on: dateSchema, ends_on: dateSchema })
    .refine((args) => args.ends_on >= args.starts_on, { message: 'ends_on is before starts_on', path: ['ends_on'] })
    .refine((args) => daysBetween(args.starts_on, args.ends_on) < CYCLE_MAX_DAYS, {
      message: `A cycle is at most ${CYCLE_MAX_DAYS} days`,
      path: ['ends_on'],
    }),
  result: empty,
  online: true,
});

/** Ends the running cycle early: yesterday was its last day, and its unfinished issues move on. */
export const cycleEnd = defineMutation({
  name: 'cycle.end',
  args: z.strictObject({ cycle_id: uuidSchema }),
  result: empty,
  online: true,
});

const projectBase = { id: uuid7Schema, team_id: uuidSchema, name: syncNameSchema, prefix: projectPrefixSchema };

/** `member_ids` only when `access` is `private`. */
export const projectCreate = defineMutation({
  name: 'project.create',
  args: z.discriminatedUnion('access', [
    z.strictObject({ ...projectBase, access: z.literal('public') }),
    z.strictObject({ ...projectBase, access: z.literal('private'), member_ids: memberIds.optional() }),
  ]),
  result: empty,
  online: true,
});

export const projectRename = defineMutation({
  name: 'project.rename',
  args: z.strictObject({ project_id: uuidSchema, name: syncNameSchema }),
  result: empty,
  online: true,
});

/** `member_ids` (who stays) required when going `private`, absent when `public`. */
export const projectSetAccess = defineMutation({
  name: 'project.set_access',
  args: z.discriminatedUnion('access', [
    z.strictObject({ project_id: uuidSchema, access: z.literal('public') }),
    z.strictObject({ project_id: uuidSchema, access: z.literal('private'), member_ids: memberIds }),
  ]),
  result: empty,
  online: true,
});

export const projectArchive = defineMutation({
  name: 'project.archive',
  args: z.strictObject({ project_id: uuidSchema }),
  result: empty,
  online: true,
});

export const projectMemberAdd = defineMutation({
  name: 'project_member.add',
  args: z.strictObject({ project_id: uuidSchema, user_id: uuidSchema }),
  result: empty,
  online: true,
});

export const projectMemberRemove = defineMutation({
  name: 'project_member.remove',
  args: z.strictObject({ project_id: uuidSchema, user_id: uuidSchema }),
  result: empty,
  online: true,
});

// The overview, milestones and updates of a project: any member who can see the project.

/** The overview fields to change; a field left out stays as it is. */
export const projectSetOverview = defineMutation({
  name: 'project.set_overview',
  args: z
    .strictObject({
      project_id: uuidSchema,
      description: textSchema.optional(),
      icon: projectIconSchema.nullable().optional(),
      color: labelColorSchema.nullable().optional(),
      status: projectStatusSchema.optional(),
      priority: issuePrioritySchema.optional(),
      lead_id: uuidSchema.nullable().optional(),
      start_date: dateSchema.nullable().optional(),
      target_date: dateSchema.nullable().optional(),
    })
    .refine((args) => Object.keys(args).length > 1, { message: 'Needs at least one field to change' })
    .refine((args) => !args.start_date || !args.target_date || args.start_date <= args.target_date, {
      message: 'The target date is before the start date',
      path: ['target_date'],
    }),
  result: empty,
  online: true,
});

export const projectUnarchive = defineMutation({
  name: 'project.unarchive',
  args: z.strictObject({ project_id: uuidSchema }),
  result: empty,
  online: true,
});

export const milestoneCreate = defineMutation({
  name: 'milestone.create',
  args: z.strictObject({
    id: uuid7Schema,
    project_id: uuidSchema,
    name: syncNameSchema,
    /** Markdown. */
    description: textSchema.optional(),
    target_date: dateSchema.nullable().optional(),
  }),
  result: empty,
  online: true,
});

export const milestoneUpdate = defineMutation({
  name: 'milestone.update',
  args: z
    .strictObject({
      milestone_id: uuidSchema,
      name: syncNameSchema.optional(),
      description: textSchema.optional(),
      target_date: dateSchema.nullable().optional(),
    })
    .refine((args) => Object.keys(args).length > 1, { message: 'Needs at least one field to change' }),
  result: empty,
  online: true,
});

/** Its issues stay, without a milestone. */
export const milestoneDelete = defineMutation({
  name: 'milestone.delete',
  args: z.strictObject({ milestone_id: uuidSchema }),
  result: empty,
  online: true,
});

export const projectUpdateCreate = defineMutation({
  name: 'project_update.create',
  args: z.strictObject({ id: uuid7Schema, project_id: uuidSchema, health: projectHealthSchema, body: bodySchema }),
  result: empty,
  online: true,
});

/** By its author. */
export const projectUpdateEdit = defineMutation({
  name: 'project_update.edit',
  args: z
    .strictObject({
      project_update_id: uuidSchema,
      health: projectHealthSchema.optional(),
      body: bodySchema.optional(),
    })
    .refine((args) => args.health !== undefined || args.body !== undefined, {
      message: 'Needs at least one of health, body',
    }),
  result: empty,
  online: true,
});

/** By its author or an owner. */
export const projectUpdateDelete = defineMutation({
  name: 'project_update.delete',
  args: z.strictObject({ project_update_id: uuidSchema }),
  result: empty,
  online: true,
});

// Initiatives (#709): any member of the workspace. A project is added or taken out only by someone who can see it.

const initiativeFields = {
  description: textSchema.optional(),
  icon: projectIconSchema.nullable().optional(),
  color: labelColorSchema.nullable().optional(),
  status: initiativeStatusSchema.optional(),
  owner_id: uuidSchema.nullable().optional(),
  target_date: dateSchema.nullable().optional(),
  /** The initiative this one is part of (#810). */
  parent_id: uuidSchema.nullable().optional(),
};

export const initiativeCreate = defineMutation({
  name: 'initiative.create',
  args: z.strictObject({ id: uuid7Schema, name: syncNameSchema, ...initiativeFields }),
  result: empty,
  online: true,
});

/** The fields to change; a field left out stays as it is. */
export const initiativeUpdate = defineMutation({
  name: 'initiative.update',
  args: z
    .strictObject({ initiative_id: uuidSchema, name: syncNameSchema.optional(), ...initiativeFields })
    .refine((args) => Object.keys(args).length > 1, { message: 'Needs at least one field to change' }),
  result: empty,
  online: true,
});

/** The person hears about the initiative's updates, whatever the automatic rules say (#810). */
export const initiativeSubscribe = defineMutation({
  name: 'initiative.subscribe',
  args: z.strictObject({ initiative_id: uuidSchema }),
  result: empty,
  online: true,
});

/** A manual unsubscribe wins over the automatic rules (#810). */
export const initiativeUnsubscribe = defineMutation({
  name: 'initiative.unsubscribe',
  args: z.strictObject({ initiative_id: uuidSchema }),
  result: empty,
  online: true,
});

/**
 * By its creator or an owner of the workspace. Its projects stay, its sub-initiatives move up to its parent, and its
 * updates go with it.
 */
export const initiativeDelete = defineMutation({
  name: 'initiative.delete',
  args: z.strictObject({ initiative_id: uuidSchema }),
  result: empty,
  online: true,
});

export const initiativeAddProject = defineMutation({
  name: 'initiative.add_project',
  args: z.strictObject({ initiative_id: uuidSchema, project_id: uuidSchema }),
  result: empty,
  online: true,
});

export const initiativeRemoveProject = defineMutation({
  name: 'initiative.remove_project',
  args: z.strictObject({ initiative_id: uuidSchema, project_id: uuidSchema }),
  result: empty,
  online: true,
});

export const initiativeUpdateCreate = defineMutation({
  name: 'initiative_update.create',
  args: z.strictObject({ id: uuid7Schema, initiative_id: uuidSchema, health: projectHealthSchema, body: bodySchema }),
  result: empty,
  online: true,
});

/** By its author. */
export const initiativeUpdateEdit = defineMutation({
  name: 'initiative_update.edit',
  args: z
    .strictObject({
      initiative_update_id: uuidSchema,
      health: projectHealthSchema.optional(),
      body: bodySchema.optional(),
    })
    .refine((args) => args.health !== undefined || args.body !== undefined, {
      message: 'Needs at least one of health, body',
    }),
  result: empty,
  online: true,
});

/** By its author or an owner. */
export const initiativeUpdateDelete = defineMutation({
  name: 'initiative_update.delete',
  args: z.strictObject({ initiative_update_id: uuidSchema }),
  result: empty,
  online: true,
});

// Comments and reactions on project updates (#775): any member who can see the project.

export const projectUpdateCommentCreate = defineMutation({
  name: 'project_update_comment.create',
  args: z.strictObject({ id: uuid7Schema, project_update_id: uuidSchema, body: bodySchema }),
  result: empty,
  online: true,
});

/** By its author. */
export const projectUpdateCommentEdit = defineMutation({
  name: 'project_update_comment.edit',
  args: z.strictObject({ comment_id: uuidSchema, body: bodySchema }),
  result: empty,
  online: true,
});

/** By its author, an owner or an admin. Its reactions go with it. */
export const projectUpdateCommentDelete = defineMutation({
  name: 'project_update_comment.delete',
  args: z.strictObject({ comment_id: uuidSchema }),
  result: empty,
  online: true,
});

/** One person's emoji on a project update, or, with `comment_id`, on a comment of it. */
const updateReactionTarget = {
  project_update_id: uuidSchema,
  comment_id: uuidSchema.nullable().optional(),
  emoji: emojiSchema,
};

export const projectUpdateReactionAdd = defineMutation({
  name: 'project_update_reaction.add',
  args: z.strictObject({ id: uuid7Schema, ...updateReactionTarget }),
  result: empty,
  online: true,
});

export const projectUpdateReactionRemove = defineMutation({
  name: 'project_update_reaction.remove',
  args: z.strictObject(updateReactionTarget),
  result: empty,
  online: true,
});

// Issue templates and their schedules (#703): a workspace template by an owner, a team template by the team's people.

export const issueTemplateCreate = defineMutation({
  name: 'issue_template.create',
  args: createIssueTemplateSchema,
  result: empty,
  online: true,
});

/** Replaces what a person edits of a template; where it belongs stays. */
export const issueTemplateUpdate = defineMutation({
  name: 'issue_template.update',
  args: updateIssueTemplateSchema,
  result: empty,
  online: true,
});

export const issueTemplateDelete = defineMutation({
  name: 'issue_template.delete',
  args: z.strictObject({ template_id: uuidSchema }),
  result: empty,
  online: true,
});

/** Every mutation of protocol version 1. Server handlers and client mutators are keyed by these names. */
// Documents and their comments (#710): anyone who sees the place of the document (the workspace, a team, a project).

const documentField = <Shape extends z.ZodRawShape>(shape: Shape) =>
  z.strictObject({ document_id: uuidSchema, ...shape });

export const documentCreate = defineMutation({
  name: 'document.create',
  args: z
    .strictObject({
      id: uuid7Schema,
      title: titleSchema,
      content: textSchema.optional(),
      /** At most one of the two; neither is a document of the workspace. */
      team_id: uuidSchema.nullable().optional(),
      project_id: uuidSchema.nullable().optional(),
      /** A document of the same place to nest under. */
      parent_id: uuidSchema.nullable().optional(),
    })
    .refine((args) => !args.team_id || !args.project_id, {
      message: 'A document is a team’s or a project’s, not both',
      path: ['project_id'],
    }),
  result: empty,
  online: false,
});

/**
 * `base_title` is the title the person renamed: another one meanwhile refuses the change (`description_conflict`), so
 * two renames never replace each other unseen.
 */
export const documentSetTitle = defineMutation({
  name: 'document.set_title',
  args: documentField({ title: titleSchema, base_title: titleSchema }),
  result: empty,
  online: false,
});

/**
 * Like `issue.set_description`: a `base_version` other than the document's is `description_conflict`. `new_version`
 * keeps the text it replaces as a version of its own in the history ("Use mine", restoring a version).
 */
export const documentSetContent = defineMutation({
  name: 'document.set_content',
  args: documentField({
    content: textSchema,
    base_version: z.int().nonnegative(),
    new_version: z.boolean().optional(),
  }),
  result: z.object({ content_version: z.int().nonnegative() }),
  online: false,
});

/** Moves a document, with everything under it, to a place and a parent in that place. */
export const documentMove = defineMutation({
  name: 'document.move',
  args: documentField({
    team_id: uuidSchema.nullable(),
    project_id: uuidSchema.nullable(),
    parent_id: uuidSchema.nullable(),
  }).refine((args) => !args.team_id || !args.project_id, {
    message: 'A document is a team’s or a project’s, not both',
    path: ['project_id'],
  }),
  result: empty,
  online: true,
});

/** The icon of a document and its colour; a field left out stays as it is, and `null` takes it off. */
export const documentSetAppearance = defineMutation({
  name: 'document.set_appearance',
  args: documentField({
    icon: projectIconSchema.nullable().optional(),
    color: labelColorSchema.nullable().optional(),
  }).refine((args) => args.icon !== undefined || args.color !== undefined, { message: 'Needs an icon or a colour' }),
  result: empty,
  online: false,
});

/** Puts the person's emoji on a document, or takes it off. */
export const documentReact = defineMutation({
  name: 'document.react',
  args: documentField({ emoji: emojiSchema, reacted: z.boolean() }),
  result: empty,
  online: false,
});

/** To the trash, with everything under it. */
export const documentDelete = defineMutation({
  name: 'document.delete',
  args: documentField({}),
  result: empty,
  online: false,
});

export const documentRestore = defineMutation({
  name: 'document.restore',
  args: documentField({}),
  result: empty,
  online: true,
});

/** The person hears about the document's comments, whatever the automatic rules say (#810). */
export const documentSubscribe = defineMutation({
  name: 'document.subscribe',
  args: documentField({}),
  result: empty,
  online: true,
});

/** A manual unsubscribe wins over the automatic rules (#810). A mention still reaches the person. */
export const documentUnsubscribe = defineMutation({
  name: 'document.unsubscribe',
  args: documentField({}),
  result: empty,
  online: true,
});

const documentTemplateFields = {
  name: syncNameSchema,
  title: titleSchema,
  content: textSchema,
  icon: projectIconSchema.nullable(),
  color: labelColorSchema.nullable(),
};

/** `team_id` null is a template of the whole workspace: its owners' and admins' to change (#810). */
export const documentTemplateCreate = defineMutation({
  name: 'document_template.create',
  args: z.strictObject({ id: uuid7Schema, team_id: uuidSchema.nullable(), ...documentTemplateFields }),
  result: empty,
  online: true,
});

/** Replaces what a person edits of a template; where it belongs stays. */
export const documentTemplateUpdate = defineMutation({
  name: 'document_template.update',
  args: z.strictObject({ template_id: uuidSchema, ...documentTemplateFields }),
  result: empty,
  online: true,
});

export const documentTemplateDelete = defineMutation({
  name: 'document_template.delete',
  args: z.strictObject({ template_id: uuidSchema }),
  result: empty,
  online: true,
});

export const documentCommentCreate = defineMutation({
  name: 'document_comment.create',
  args: z.strictObject({
    id: uuid7Schema,
    document_id: uuidSchema,
    body: bodySchema,
    /** The first comment of the thread this one replies in: threads are one level deep. */
    parent_id: uuidSchema.nullable().optional(),
  }),
  result: empty,
  online: false,
});

export const documentCommentEdit = defineMutation({
  name: 'document_comment.edit',
  args: z.strictObject({ document_comment_id: uuidSchema, body: bodySchema }),
  result: empty,
  online: false,
});

export const documentCommentDelete = defineMutation({
  name: 'document_comment.delete',
  args: z.strictObject({ document_comment_id: uuidSchema }),
  result: empty,
  online: false,
});

export const documentCommentSetResolved = defineMutation({
  name: 'document_comment.set_resolved',
  args: z.strictObject({ document_comment_id: uuidSchema, resolved: z.boolean() }),
  result: empty,
  online: false,
});

/** Puts the person's emoji on a comment, or takes it off. */
export const documentCommentReact = defineMutation({
  name: 'document_comment.react',
  args: z.strictObject({ document_comment_id: uuidSchema, emoji: emojiSchema, reacted: z.boolean() }),
  result: empty,
  online: false,
});

export const mutationRegistry = createMutationRegistry([
  documentCreate,
  documentSetTitle,
  documentSetContent,
  documentSetAppearance,
  documentReact,
  documentMove,
  documentDelete,
  documentRestore,
  documentSubscribe,
  documentUnsubscribe,
  documentTemplateCreate,
  documentTemplateUpdate,
  documentTemplateDelete,
  documentCommentCreate,
  documentCommentEdit,
  documentCommentDelete,
  documentCommentSetResolved,
  documentCommentReact,
  issueCreate,
  issueSetTitle,
  issueSetDescription,
  issueSetStatus,
  issueSetPriority,
  issueSetAssignee,
  issueAddLabel,
  issueRemoveLabel,
  issueSetDueDate,
  issueSetParent,
  issueSetCycle,
  issueSetMilestone,
  issueSetEstimate,
  issueSnooze,
  issueMarkDuplicate,
  issueMove,
  issueDelete,
  issueRestore,
  issueArchive,
  issueUnarchive,
  issueRelationAdd,
  issueRelationRemove,
  commentCreate,
  commentEdit,
  commentDelete,
  commentSetResolved,
  reactionAdd,
  reactionRemove,
  labelCreate,
  labelUpdate,
  labelDelete,
  labelMerge,
  assignmentMarkSeen,
  assignmentMarkAllSeen,
  savedViewCreate,
  savedViewUpdate,
  savedViewDelete,
  savedViewSetSharing,
  savedViewSetDisplay,
  dashboardCreate,
  dashboardRename,
  dashboardAddChart,
  dashboardRemoveChart,
  dashboardSetSharing,
  dashboardDelete,
  notificationMarkRead,
  notificationMarkUnread,
  notificationMarkAllRead,
  notificationSnooze,
  notificationDelete,
  notificationDeleteAll,
  notificationSetArchived,
  notificationArchiveAll,
  issueSetReminder,
  issueSubscribe,
  issueUnsubscribe,
  notificationPreferenceSet,
  preferenceSetGroupCollapsed,
  favoriteAdd,
  favoriteRemove,
  favoriteMove,
  userSetName,
  workspaceRename,
  workspaceLeave,
  workspaceDelete,
  workspaceRestore,
  workspaceMemberSetRole,
  workspaceMemberRemove,
  teamCreate,
  teamSetAccess,
  teamSetParent,
  teamJoin,
  teamLeave,
  teamRename,
  teamMemberAdd,
  teamMemberRemove,
  teamSetCycleSettings,
  teamStatusCreate,
  teamStatusUpdate,
  teamStatusDelete,
  teamStatusReorder,
  teamSetEstimateScale,
  teamSetTriage,
  teamSetSlaRules,
  teamSetLifecycleSettings,
  cycleRename,
  teamSetCycleOptions,
  cycleSetDescription,
  cycleSetDates,
  cycleEnd,
  projectCreate,
  projectRename,
  projectSetAccess,
  projectArchive,
  projectMemberAdd,
  projectMemberRemove,
  projectSetOverview,
  projectUnarchive,
  milestoneCreate,
  milestoneUpdate,
  milestoneDelete,
  projectUpdateCreate,
  projectUpdateEdit,
  projectUpdateDelete,
  projectUpdateCommentCreate,
  projectUpdateCommentEdit,
  projectUpdateCommentDelete,
  projectUpdateReactionAdd,
  projectUpdateReactionRemove,
  initiativeCreate,
  initiativeUpdate,
  initiativeDelete,
  initiativeSubscribe,
  initiativeUnsubscribe,
  initiativeAddProject,
  initiativeRemoveProject,
  initiativeUpdateCreate,
  initiativeUpdateEdit,
  initiativeUpdateDelete,
  issueTemplateCreate,
  issueTemplateUpdate,
  issueTemplateDelete,
]);

type Definition = (typeof mutationRegistry.definitions)[number];
type DefinitionOf<N extends MutationName> = Extract<Definition, { name: N }>;

export type MutationName = Definition['name'];
/** The arguments of a mutation, as sent. */
export type MutationArgs<N extends MutationName> = z.input<DefinitionOf<N>['args']>;
/** The arguments after validation (names trimmed). What a server handler gets. */
export type ParsedMutationArgs<N extends MutationName> = z.output<DefinitionOf<N>['args']>;
export type MutationResult<N extends MutationName> = z.output<DefinitionOf<N>['result']>;

/** Mutations a client may queue offline and apply optimistically. */
export type OfflineMutationName = Extract<Definition, { online: false }>['name'];

/**
 * The server's push handlers (#152–#154): one per name, so a missing handler is a type error. `Context` is what the
 * server passes in (the transaction, the person, the workspace).
 */
export type MutationHandlers<Context> = {
  [N in MutationName]: (args: ParsedMutationArgs<N>, context: Context) => Promise<MutationResult<N>>;
};

// The client's optimistic mutators and their view: `OptimisticMutators` in `optimistic.ts`.
