import { z } from 'zod';
import { attachmentSchema } from './attachment.js';
import { cycleCooldownWeeksSchema, cycleLengthWeeksSchema, cycleStartWeekdaySchema } from './cycle.js';
import { dashboardChartSchema, dashboardChartsSchema } from './dashboard.js';
import { displayOptionsSchema } from './display-options.js';
import { estimateScaleSchema } from './estimate.js';
import { initiativeStatusSchema } from './initiative.js';
import { labelColorSchema } from './issue.js';
import { issueRefSchema } from './issue-api.js';
import { issueFilterSchema } from './issue-filter.js';
import { issuePrioritySchema } from './issue-priority.js';
import { issueStatusSchema, workflowStatusSchema } from './issue-status.js';
import { templateRepeatSchema, templateSubIssueSchema } from './issue-template.js';
import { lifecycleMonthsSchema } from './lifecycle.js';
import { projectAccessSchema, projectPrefixSchema, teamAccessSchema } from './organization.js';
import { projectHealthSchema, projectIconSchema, projectStatusSchema } from './project.js';
import { emojiSchema } from './reaction.js';
import { slaHoursSchema } from './sla.js';
import { syncRowSchemas } from './sync/rows.js';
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
  uuidSchema,
} from './sync/types.js';
import { teamStatusNameSchema } from './team-status.js';

// The HTTP endpoints of everything around issues (#713): initiatives, documents, project overviews, milestones and
// updates, team settings, statuses and cycles, templates, saved views and more. As in `issue-api.ts`, every write is
// a mutation of the registry, so a body here is the mutation's arguments without the ids that the path names. A read
// answers the rows the sync protocol sends (`syncRowSchemas`), filtered as a pull is.

/** The most items a page of these lists holds, and what it holds when `limit` is left out. */
export const RESOURCE_API_PAGE_MAX = 100;
export const RESOURCE_API_PAGE_DEFAULT = 50;

const atLeastOne = (body: Record<string, unknown>) => Object.values(body).some((value) => value !== undefined);
const NEEDS_ONE = { message: 'Needs at least one field to change' };

// Path parameters.

const id = uuidSchema;
export const initiativeParamsSchema = z.object({ initiativeId: id });
export const initiativeProjectParamsSchema = z.object({ initiativeId: id, projectId: id });
export const initiativeUpdateParamsSchema = z.object({ updateId: id });
export const milestoneParamsSchema = z.object({ milestoneId: id });
export const projectUpdateParamsSchema = z.object({ updateId: id });
export const projectUpdateCommentParamsSchema = z.object({ commentId: id });
export const projectUpdateReactionParamsSchema = z.object({ updateId: id, emoji: emojiSchema });
export const documentCommentParamsSchema = z.object({ commentId: uuidSchema });
export const documentReactionParamsSchema = z.object({ documentId: uuidSchema, emoji: emojiSchema });
export const documentCommentReactionParamsSchema = z.object({ commentId: uuidSchema, emoji: emojiSchema });
export const cycleParamsSchema = z.object({ cycleId: id });
export const teamInWorkspaceParamsSchema = z.object({ workspaceId: id, teamId: id });
export const teamStatusParamsSchema = z.object({ workspaceId: id, teamId: id, statusId: id });
export const templateParamsSchema = z.object({ templateId: id });
export const viewParamsSchema = z.object({ viewId: id });
export const dashboardParamsSchema = z.object({ dashboardId: id });
export const labelParamsSchema = z.object({ labelId: id });
export const notificationParamsSchema = z.object({ notificationId: id });
export const teamMemberInWorkspaceParamsSchema = z.object({ workspaceId: id, teamId: id, userId: id });
export const issueCommentRefParamsSchema = z.object({ idOrKey: issueRefSchema, commentId: uuidSchema });

export type InitiativeParams = z.infer<typeof initiativeParamsSchema>;
export type InitiativeProjectParams = z.infer<typeof initiativeProjectParamsSchema>;
export type InitiativeUpdateParams = z.infer<typeof initiativeUpdateParamsSchema>;
export type MilestoneParams = z.infer<typeof milestoneParamsSchema>;
export type ProjectUpdateParams = z.infer<typeof projectUpdateParamsSchema>;
export type ProjectUpdateCommentParams = z.infer<typeof projectUpdateCommentParamsSchema>;
export type ProjectUpdateReactionParams = z.infer<typeof projectUpdateReactionParamsSchema>;
export type DocumentCommentParams = z.infer<typeof documentCommentParamsSchema>;
export type DocumentReactionParams = z.infer<typeof documentReactionParamsSchema>;
export type DocumentCommentReactionParams = z.infer<typeof documentCommentReactionParamsSchema>;
export type CycleParams = z.infer<typeof cycleParamsSchema>;
export type TeamInWorkspaceParams = z.infer<typeof teamInWorkspaceParamsSchema>;
export type TeamStatusParams = z.infer<typeof teamStatusParamsSchema>;
export type TemplateParams = z.infer<typeof templateParamsSchema>;
export type ViewParams = z.infer<typeof viewParamsSchema>;
export type DashboardParams = z.infer<typeof dashboardParamsSchema>;
export type LabelParams = z.infer<typeof labelParamsSchema>;
export type NotificationParams = z.infer<typeof notificationParamsSchema>;
export type TeamMemberInWorkspaceParams = z.infer<typeof teamMemberInWorkspaceParamsSchema>;
export type IssueCommentRefParams = z.infer<typeof issueCommentRefParamsSchema>;

// Queries.

const limitSchema = z
  .string()
  .regex(/^[0-9]{1,4}$/, 'Must be a whole number')
  .refine((value) => Number(value) >= 1 && Number(value) <= RESOURCE_API_PAGE_MAX, {
    message: `Must be from 1 to ${RESOURCE_API_PAGE_MAX}`,
  });
const paging = { limit: limitSchema.optional(), cursor: z.string().min(1).max(512).optional() };

export const resourcePageQuerySchema = z.strictObject(paging);
export type ResourcePageQuery = z.infer<typeof resourcePageQuerySchema>;

export const documentListQuerySchema = z.strictObject({
  team_id: uuidSchema.optional(),
  project_id: uuidSchema.optional(),
  /** The documents nested right under one. */
  parent_id: uuidSchema.optional(),
  ...paging,
});
export type DocumentListQuery = z.infer<typeof documentListQuerySchema>;

export const templateListQuerySchema = z.strictObject({ team_id: uuidSchema.optional(), ...paging });
export type TemplateListQuery = z.infer<typeof templateListQuerySchema>;

export const updateReactionQuerySchema = z.strictObject({ comment_id: uuidSchema.optional() });
export type UpdateReactionQuery = z.infer<typeof updateReactionQuerySchema>;

export const statusDeleteQuerySchema = z.strictObject({ move_to_id: uuidSchema.optional() });
export type StatusDeleteQuery = z.infer<typeof statusDeleteQuerySchema>;

// Bodies.

const initiativeFields = {
  description: textSchema.optional(),
  icon: projectIconSchema.nullable().optional(),
  color: labelColorSchema.nullable().optional(),
  status: initiativeStatusSchema.optional(),
  owner_id: uuidSchema.nullable().optional(),
  target_date: dateSchema.nullable().optional(),
  /** The initiative this one is part of (#810), up to five levels deep. */
  parent_id: uuidSchema.nullable().optional(),
};
export const createInitiativeBodySchema = z.strictObject({ name: syncNameSchema, ...initiativeFields });
export const updateInitiativeBodySchema = z
  .strictObject({ name: syncNameSchema.optional(), ...initiativeFields })
  .refine(atLeastOne, NEEDS_ONE);
export type CreateInitiativeBody = z.infer<typeof createInitiativeBodySchema>;
export type UpdateInitiativeBody = z.infer<typeof updateInitiativeBodySchema>;

/** A status update of a project or of an initiative. */
export const createStatusUpdateBodySchema = z.strictObject({ health: projectHealthSchema, body: bodySchema });
export const editStatusUpdateBodySchema = z
  .strictObject({ health: projectHealthSchema.optional(), body: bodySchema.optional() })
  .refine(atLeastOne, NEEDS_ONE);
export type CreateStatusUpdateBody = z.infer<typeof createStatusUpdateBodySchema>;
export type EditStatusUpdateBody = z.infer<typeof editStatusUpdateBodySchema>;

/** A comment on a project update, or the new text of a comment. */
export const commentTextBodySchema = z.strictObject({ body: bodySchema });
export type CommentTextBody = z.infer<typeof commentTextBodySchema>;

export const projectOverviewBodySchema = z
  .strictObject({
    /** Renaming is for owners and admins; the rest for anyone who sees the project. The prefix never changes. */
    name: syncNameSchema.optional(),
    description: textSchema.optional(),
    icon: projectIconSchema.nullable().optional(),
    color: labelColorSchema.nullable().optional(),
    status: projectStatusSchema.optional(),
    priority: issuePrioritySchema.optional(),
    lead_id: uuidSchema.nullable().optional(),
    start_date: dateSchema.nullable().optional(),
    target_date: dateSchema.nullable().optional(),
  })
  .refine(atLeastOne, NEEDS_ONE);
export type ProjectOverviewBody = z.infer<typeof projectOverviewBodySchema>;

// Projects, teams and their members, and what changes where an issue or a label is. Owners and admins make and
// archive (docs/architecture/permissions.md).

const memberIdsSchema = uniqueList(uuidSchema, 500);

export const createProjectBodySchema = z
  .strictObject({
    team_id: uuidSchema,
    name: syncNameSchema,
    /** 2 to 5 capital letters, unique in the workspace: the WEB of WEB-42. It never changes. */
    prefix: projectPrefixSchema,
    /** Left out: `public`, everyone who sees the team. */
    access: projectAccessSchema.optional(),
    /** Who is in a private project, all of them members of its team. */
    member_ids: memberIdsSchema.optional(),
  })
  .refine((body) => body.access === 'private' || body.member_ids === undefined, {
    message: 'Only a private project has a member list',
    path: ['member_ids'],
  });
export type CreateProjectBody = z.infer<typeof createProjectBodySchema>;

export const createTeamBodySchema = z.strictObject({
  name: syncNameSchema,
  /** The prefix of the team's Triage project: 2 to 5 capital letters, unique in the workspace. */
  prefix: projectPrefixSchema,
  /** Left out: `private`. */
  access: teamAccessSchema.optional(),
  /** Makes the new team a sub-team of this one. */
  parent_id: uuidSchema.nullable().optional(),
  member_ids: memberIdsSchema.optional(),
});
export type CreateTeamBody = z.infer<typeof createTeamBodySchema>;

export const renameTeamBodySchema = z.strictObject({ name: syncNameSchema });
export type RenameTeamBody = z.infer<typeof renameTeamBodySchema>;

export const moveIssueBodySchema = z.strictObject({ project_id: uuidSchema });
export type MoveIssueBody = z.infer<typeof moveIssueBodySchema>;

export const mergeLabelBodySchema = z.strictObject({ into_label_id: uuidSchema });
export type MergeLabelBody = z.infer<typeof mergeLabelBodySchema>;

export const createMilestoneBodySchema = z.strictObject({
  name: syncNameSchema,
  description: textSchema.optional(),
  target_date: dateSchema.nullable().optional(),
});
export const updateMilestoneBodySchema = z
  .strictObject({
    name: syncNameSchema.optional(),
    description: textSchema.optional(),
    target_date: dateSchema.nullable().optional(),
  })
  .refine(atLeastOne, NEEDS_ONE);
export type CreateMilestoneBody = z.infer<typeof createMilestoneBodySchema>;
export type UpdateMilestoneBody = z.infer<typeof updateMilestoneBodySchema>;

export const createDocumentBodySchema = z
  .strictObject({
    title: titleSchema,
    content: textSchema.optional(),
    /** At most one of the two; neither is a document of the workspace. */
    team_id: uuidSchema.nullable().optional(),
    project_id: uuidSchema.nullable().optional(),
    parent_id: uuidSchema.nullable().optional(),
  })
  .refine((body) => !body.team_id || !body.project_id, {
    message: 'A document is a team’s or a project’s, not both',
    path: ['project_id'],
  });
export type CreateDocumentBody = z.infer<typeof createDocumentBodySchema>;

export const updateDocumentBodySchema = z
  .strictObject({
    title: titleSchema.optional(),
    content: textSchema.optional(),
    /** The `content_version` the new text is based on. Required with `content`. */
    content_version: z.int().nonnegative().optional(),
    icon: projectIconSchema.nullable().optional(),
    color: labelColorSchema.nullable().optional(),
  })
  .refine(atLeastOne, NEEDS_ONE)
  .refine((body) => (body.content === undefined) === (body.content_version === undefined), {
    message: 'content and content_version go together',
    path: ['content_version'],
  });
export type UpdateDocumentBody = z.infer<typeof updateDocumentBodySchema>;

/** Where a document goes: a team, a project, or neither for the workspace; and the document it goes under. */
export const moveDocumentBodySchema = z
  .strictObject({
    team_id: uuidSchema.nullable().default(null),
    project_id: uuidSchema.nullable().default(null),
    parent_id: uuidSchema.nullable().default(null),
  })
  .refine((body) => !body.team_id || !body.project_id, {
    message: 'A document is a team’s or a project’s, not both',
    path: ['project_id'],
  });
export type MoveDocumentBody = z.infer<typeof moveDocumentBodySchema>;

export const createDocumentCommentBodySchema = z.strictObject({
  body: bodySchema,
  parent_id: uuidSchema.nullable().optional(),
});
export type CreateDocumentCommentBody = z.infer<typeof createDocumentCommentBodySchema>;

/** A key left out keeps its value. `estimate_scale`, triage, SLA hours, cycles and the automations of a team. */
export const updateTeamSettingsBodySchema = z
  .strictObject({
    estimate_scale: estimateScaleSchema.optional(),
    triage_enabled: z.boolean().optional(),
    sla_urgent_hours: slaHoursSchema.nullable().optional(),
    sla_high_hours: slaHoursSchema.nullable().optional(),
    sla_medium_hours: slaHoursSchema.nullable().optional(),
    sla_low_hours: slaHoursSchema.nullable().optional(),
    cycles_enabled: z.boolean().optional(),
    cycle_length_weeks: cycleLengthWeeksSchema.optional(),
    cycle_start_weekday: cycleStartWeekdaySchema.optional(),
    cycle_cooldown_weeks: cycleCooldownWeeksSchema.optional(),
    cycle_auto_add: z.boolean().optional(),
    auto_close_months: lifecycleMonthsSchema.nullable().optional(),
    auto_archive_months: lifecycleMonthsSchema.nullable().optional(),
  })
  .refine(atLeastOne, NEEDS_ONE);
export type UpdateTeamSettingsBody = z.infer<typeof updateTeamSettingsBodySchema>;

export const updateTeamStatusBodySchema = z
  .strictObject({ name: teamStatusNameSchema.optional(), color: labelColorSchema.nullable().optional() })
  .refine(atLeastOne, NEEDS_ONE);
export type UpdateTeamStatusBody = z.infer<typeof updateTeamStatusBodySchema>;

export const reorderTeamStatusesBodySchema = z.strictObject({
  category: issueStatusSchema,
  ids: uniqueList(uuidSchema),
});
export type ReorderTeamStatusesBody = z.infer<typeof reorderTeamStatusesBodySchema>;

export const updateCycleBodySchema = z
  .strictObject({
    /** `null` takes the name away. */
    name: syncNameSchema.nullable().optional(),
    description: textSchema.optional(),
    starts_on: dateSchema.optional(),
    ends_on: dateSchema.optional(),
  })
  .refine(atLeastOne, NEEDS_ONE)
  .refine((body) => (body.starts_on === undefined) === (body.ends_on === undefined), {
    message: 'starts_on and ends_on go together',
    path: ['ends_on'],
  });
export type UpdateCycleBody = z.infer<typeof updateCycleBodySchema>;

const templateFields = {
  name: syncNameSchema,
  title: z.string().max(500),
  description: textSchema,
  status: workflowStatusSchema.nullable(),
  status_id: uuidSchema.nullable(),
  priority: issuePrioritySchema.nullable(),
  estimate: z.int().positive().nullable(),
  assignee_id: uuidSchema.nullable(),
  label_ids: uniqueList(uuidSchema),
  project_id: uuidSchema.nullable(),
  due_in_days: z.int().nonnegative().nullable(),
  sub_issues: z.array(templateSubIssueSchema).max(20),
  /** The schedule of a recurring issue, or `null` for none. */
  repeat: templateRepeatSchema.nullable(),
};

/** A field left out is empty. A template without `team_id` is the workspace's. */
export const createTemplateBodySchema = z.strictObject({
  name: templateFields.name,
  team_id: uuidSchema.nullable().optional(),
  title: templateFields.title.optional(),
  description: templateFields.description.optional(),
  status: templateFields.status.optional(),
  status_id: templateFields.status_id.optional(),
  priority: templateFields.priority.optional(),
  estimate: templateFields.estimate.optional(),
  assignee_id: templateFields.assignee_id.optional(),
  label_ids: templateFields.label_ids.optional(),
  project_id: templateFields.project_id.optional(),
  due_in_days: templateFields.due_in_days.optional(),
  sub_issues: templateFields.sub_issues.optional(),
  repeat: templateFields.repeat.optional(),
});
export type CreateTemplateBody = z.infer<typeof createTemplateBodySchema>;

/** A field left out keeps its value. */
export const updateTemplateBodySchema = createTemplateBodySchema
  .omit({ team_id: true })
  .partial()
  .refine(atLeastOne, NEEDS_ONE);
export type UpdateTemplateBody = z.infer<typeof updateTemplateBodySchema>;

export const createViewBodySchema = z.strictObject({
  name: syncNameSchema,
  /** `project` needs `project_id`, `team` needs `team_id`. */
  scope: z.enum(['project', 'team', 'my_issues']),
  project_id: uuidSchema.optional(),
  team_id: uuidSchema.optional(),
  /** The same model as the `filter` parameter of the issue list. */
  filters: issueFilterSchema,
  layout: savedViewLayoutSchema.optional(),
});
export type CreateViewBody = z.infer<typeof createViewBodySchema>;

export const updateViewBodySchema = z
  .strictObject({
    name: syncNameSchema.optional(),
    filters: issueFilterSchema.optional(),
    layout: savedViewLayoutSchema.optional(),
    display: displayOptionsSchema.nullable().optional(),
    /** A team shares the view with it, `null` makes it personal again. */
    shared_with_team_id: uuidSchema.nullable().optional(),
  })
  .refine(atLeastOne, NEEDS_ONE);
export type UpdateViewBody = z.infer<typeof updateViewBodySchema>;

export const createDashboardBodySchema = z.strictObject({
  name: syncNameSchema,
  /** Each chart is the query string of the Insights page's address; empty is the count by status. */
  charts: dashboardChartsSchema.optional(),
});
export type CreateDashboardBody = z.infer<typeof createDashboardBodySchema>;

/** Charts are added and removed one at a time, so that two writers keep each other's. A removal is applied first. */
export const updateDashboardBodySchema = z
  .strictObject({
    name: syncNameSchema.optional(),
    add_chart: dashboardChartSchema.optional(),
    remove_chart: dashboardChartSchema.optional(),
    /** A team shares the dashboard with it, `null` makes it personal again. */
    shared_with_team_id: uuidSchema.nullable().optional(),
  })
  .refine(atLeastOne, NEEDS_ONE);
export type UpdateDashboardBody = z.infer<typeof updateDashboardBodySchema>;

export const updateLabelBodySchema = z
  .strictObject({
    name: syncNameSchema.optional(),
    color: labelColorSchema.optional(),
    description: labelDescriptionSchema.optional(),
    /** The group the label is in, `null` for none. */
    parent_id: uuidSchema.nullable().optional(),
  })
  .refine(atLeastOne, NEEDS_ONE);
export type UpdateLabelBody = z.infer<typeof updateLabelBodySchema>;

export const duplicateIssueBodySchema = z.strictObject({ with_sub_issues: z.boolean().optional() });
export type DuplicateIssueBody = z.infer<typeof duplicateIssueBodySchema>;

/** `PUT /api/issues/{idOrKey}/duplicate-of`: the issue this one repeats. */
export const markDuplicateBodySchema = z.strictObject({ issue: issueRefSchema });
export type MarkDuplicateBody = z.infer<typeof markDuplicateBodySchema>;

export const issueReminderBodySchema = z.strictObject({ remind_at: timestampSchema });
export type IssueReminderBody = z.infer<typeof issueReminderBodySchema>;

export const notificationSnoozeBodySchema = z.strictObject({
  /** `null` brings it back now. */
  until: timestampSchema.nullable(),
});
export type NotificationSnoozeBody = z.infer<typeof notificationSnoozeBodySchema>;

/** `PUT /api/notifications/{id}/archived`: `true` puts it in the archive, `false` takes it back. */
export const notificationReadBodySchema = z.strictObject({ read: z.boolean() });
export type NotificationReadBody = z.infer<typeof notificationReadBodySchema>;

export const notificationArchivedBodySchema = z.strictObject({ archived: z.boolean() });
export type NotificationArchivedBody = z.infer<typeof notificationArchivedBodySchema>;

// Responses.

const pageOf = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), next_cursor: z.string().nullable() });

export const deletedSchema = z.object({ id: z.uuid(), deleted: z.literal(true) });
export type Deleted = z.infer<typeof deletedSchema>;
export const doneSchema = z.object({ id: z.uuid() });
export type Done = z.infer<typeof doneSchema>;

export const initiativeSchema = syncRowSchemas.initiative;
/** With the projects in it that the caller can see. */
export const initiativeDetailSchema = initiativeSchema.extend({ project_ids: z.array(z.uuid()) });
export const initiativePageSchema = pageOf(initiativeSchema);
export const initiativeUpdateSchema = syncRowSchemas.initiative_update;
export const initiativeUpdatePageSchema = pageOf(initiativeUpdateSchema);
export const milestoneSchema = syncRowSchemas.milestone;
export const milestonePageSchema = pageOf(milestoneSchema);
export const projectDetailSchema = syncRowSchemas.project;
export const projectMemberSchema = syncRowSchemas.project_member;
export const projectMemberPageSchema = pageOf(projectMemberSchema);
export const teamMemberSchema = syncRowSchemas.team_member;
export const teamMemberPageSchema = pageOf(teamMemberSchema);
export const projectUpdateSchema = syncRowSchemas.project_update;
export const projectUpdatePageSchema = pageOf(projectUpdateSchema);
export const projectUpdateCommentSchema = syncRowSchemas.project_update_comment;
export const projectUpdateCommentPageSchema = pageOf(projectUpdateCommentSchema);
export const projectUpdateReactionPageSchema = pageOf(syncRowSchemas.project_update_reaction);
export const documentSchema = syncRowSchemas.document;
/** A document in a list: without its text. */
export const documentSummarySchema = documentSchema.omit({ content: true });
export const documentPageSchema = pageOf(documentSummarySchema);
export const documentCommentSchema = syncRowSchemas.document_comment;
export const documentCommentPageSchema = pageOf(documentCommentSchema);
export const teamDetailSchema = syncRowSchemas.team;
export const teamStatusSchema = syncRowSchemas.team_status;
export const teamStatusListSchema = z.object({ statuses: z.array(teamStatusSchema) });
export const cycleDetailSchema = syncRowSchemas.cycle;

/** How many issues (or points) are in a cycle's scope, and how many of them are started and done. */
export const cycleCountsSchema = z.object({
  scope: z.int().nonnegative(),
  /** In progress or in review. */
  started: z.int().nonnegative(),
  completed: z.int().nonnegative(),
});
/** One share of a cycle's scope. `id` is `null` for "none": no assignee, no label. */
export const cycleShareSchema = cycleCountsSchema.extend({
  id: z.uuid().nullable(),
  /** `null` for "none", and for a person who has left the workspace. */
  name: z.string().nullable(),
});
/**
 * `GET /api/cycles/{cycleId}/progress`: how far a cycle is, over the issues the caller can see (docs/product/cycles.md).
 * A finished cycle reads as it stood at the end of its last day, so what rolled over still counts as not done.
 */
export const cycleProgressSchema = cycleCountsSchema.extend({
  cycle_id: z.uuid(),
  team_id: z.uuid(),
  number: z.int().positive(),
  name: z.string().nullable(),
  starts_on: dateSchema,
  ends_on: dateSchema,
  state: z.enum(['past', 'current', 'upcoming']),
  /** The same counts in estimate points; `null` without estimates. */
  points: cycleCountsSchema.nullable(),
  /** The burn-up: one entry per day from the first to today or the last; none before the cycle starts. */
  days: z.array(cycleCountsSchema.extend({ date: dateSchema })),
  assignees: z.array(cycleShareSchema),
  /** An issue counts under each of its labels. */
  labels: z.array(cycleShareSchema),
  projects: z.array(cycleShareSchema),
  /** Highest first. */
  priorities: z.array(cycleCountsSchema.extend({ priority: issuePrioritySchema })),
});
export const templateSchema = syncRowSchemas.issue_template;
export const templatePageSchema = pageOf(templateSchema);
export const viewSchema = syncRowSchemas.saved_view;
export const viewPageSchema = pageOf(viewSchema);
export const dashboardSchema = syncRowSchemas.dashboard;
export const dashboardPageSchema = pageOf(dashboardSchema);
export const labelRowSchema = syncRowSchemas.label;
export type LabelRow = z.infer<typeof labelRowSchema>;
export const reminderSchema = z.object({ issue_id: z.uuid(), remind_at: timestampSchema.nullable() });
export type Reminder = z.infer<typeof reminderSchema>;
export const subscriptionSchema = z.object({ issue_id: z.uuid(), subscribed: z.boolean() });
export type Subscription = z.infer<typeof subscriptionSchema>;
export const attachmentListSchema = z.object({
  items: z.array(attachmentSchema.extend({ created_at: timestampSchema })),
});
export type AttachmentList = z.infer<typeof attachmentListSchema>;
export const gitLinkListSchema = z.object({ items: z.array(syncRowSchemas.issue_git_link) });

export type Initiative = z.infer<typeof initiativeSchema>;
export type InitiativeDetail = z.infer<typeof initiativeDetailSchema>;
export type InitiativePage = z.infer<typeof initiativePageSchema>;
export type InitiativeUpdateRow = z.infer<typeof initiativeUpdateSchema>;
export type InitiativeUpdatePage = z.infer<typeof initiativeUpdatePageSchema>;
export type Milestone = z.infer<typeof milestoneSchema>;
export type MilestonePage = z.infer<typeof milestonePageSchema>;
export type ProjectDetail = z.infer<typeof projectDetailSchema>;
export type ProjectMemberRow = z.infer<typeof projectMemberSchema>;
export type ProjectMemberPage = z.infer<typeof projectMemberPageSchema>;
export type TeamMemberRow = z.infer<typeof teamMemberSchema>;
export type TeamMemberPage = z.infer<typeof teamMemberPageSchema>;
export type ProjectUpdateRow = z.infer<typeof projectUpdateSchema>;
export type ProjectUpdatePage = z.infer<typeof projectUpdatePageSchema>;
export type ProjectUpdateComment = z.infer<typeof projectUpdateCommentSchema>;
export type ProjectUpdateCommentPage = z.infer<typeof projectUpdateCommentPageSchema>;
export type ProjectUpdateReactionPage = z.infer<typeof projectUpdateReactionPageSchema>;
export type DocumentRow = z.infer<typeof documentSchema>;
export type DocumentPage = z.infer<typeof documentPageSchema>;
export type DocumentComment = z.infer<typeof documentCommentSchema>;
export type DocumentCommentPage = z.infer<typeof documentCommentPageSchema>;
export type TeamDetail = z.infer<typeof teamDetailSchema>;
export type TeamStatusRow = z.infer<typeof teamStatusSchema>;
export type TeamStatusList = z.infer<typeof teamStatusListSchema>;
export type CycleDetail = z.infer<typeof cycleDetailSchema>;
export type CycleProgress = z.infer<typeof cycleProgressSchema>;
export type CycleShareRow = z.infer<typeof cycleShareSchema>;
export type Template = z.infer<typeof templateSchema>;
export type TemplatePage = z.infer<typeof templatePageSchema>;
export type View = z.infer<typeof viewSchema>;
export type ViewPage = z.infer<typeof viewPageSchema>;
export type Dashboard = z.infer<typeof dashboardSchema>;
export type DashboardPage = z.infer<typeof dashboardPageSchema>;
export type GitLinkList = z.infer<typeof gitLinkListSchema>;
