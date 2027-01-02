// Rows on the wire (docs/architecture/sync-protocol.md#rows-on-the-wire): every synced table, every column sent.
// Response schemas: unknown keys are dropped, so a newer server's extra columns don't break an older client.
import { z } from 'zod';
import { cycleCooldownWeeksSchema, cycleLengthWeeksSchema, cycleStartWeekdaySchema } from '../cycle.js';
import { displayOptionsSchema } from '../display-options.js';
import { estimateScaleSchema } from '../estimate.js';
import { favoriteKindSchema } from '../favorite.js';
import {
  gitChecksStateSchema,
  gitLinkKindSchema,
  gitLinkRelationSchema,
  gitLinkStateSchema,
  gitReviewStateSchema,
} from '../git.js';
import { initiativeStatusSchema } from '../initiative.js';
import { activityEventKindSchema, activityEventRefSideSchema, labelColorSchema } from '../issue.js';
import { issueFilterSchema, legacySavedViewFiltersSchema } from '../issue-filter.js';
import { issuePrioritySchema } from '../issue-priority.js';
import { issueRelationTypeSchema } from '../issue-relation.js';
import { issueStatusSchema } from '../issue-status.js';
import { repeatUnitSchema, templateSubIssueRowSchema } from '../issue-template.js';
import { lifecycleMonthsSchema } from '../lifecycle.js';
import { notificationTypeSchema } from '../notification.js';
import { projectAccessSchema, teamAccessSchema, workspaceRoleSchema } from '../organization.js';
import { projectHealthSchema, projectStatusSchema } from '../project.js';
import { dateSchema, savedViewLayoutSchema, savedViewScopeSchema, timestampSchema, uuidSchema } from './types.js';

/**
 * `saved_view.filters` as a request takes it: the v2 filter (`version: 2`, `match`, `conditions`, #420) or the MVP shape
 * (each key an array, `null` in `assignee_ids` for "Unassigned"), which stored views and older clients still have. The
 * mutations keep their names: this is a new optional shape of the same argument (sync-protocol.md, Versioning).
 */
export const savedViewFiltersSchema = z.union([issueFilterSchema, legacySavedViewFiltersSchema]);
export type SavedViewFilters = z.infer<typeof savedViewFiltersSchema>;

/** Text columns of rows are not re-checked for length: the server checked them on write. */
const id = uuidSchema;

/**
 * One schema per synced entity, in the order a snapshot sends them. The keys are the `entity` names on the wire.
 * Not synced: `sign_in_request`, `session`, `rate_limit_counter`, `invitation`, `workspace_counter`, `change`,
 * `client_mutation_result`.
 */
export const syncRowSchemas = {
  workspace: z.object({
    id,
    name: z.string(),
    slug: z.string(),
    /** The workspace's logo (#700), read at `/api/pictures/{id}`. Missing in a copy from before it. */
    logo_id: uuidSchema.nullable().optional(),
    /** When the workspace will be deleted (#700), `null` while it is not scheduled. Missing in an older copy. */
    delete_after: timestampSchema.nullable().optional(),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  /** Only `id`, `email`, `name` and the picture (#700), which a copy from before it has not. */
  user: z.object({ id, email: z.string(), name: z.string().nullable(), avatar_id: uuidSchema.nullable().optional() }),
  workspace_member: z.object({
    id,
    workspace_id: uuidSchema,
    user_id: uuidSchema,
    role: workspaceRoleSchema,
    removed_at: timestampSchema.nullable(),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  label: z.object({
    id,
    workspace_id: uuidSchema,
    name: z.string(),
    color: labelColorSchema,
    // Label management (#697). A row without these, from before them, is a plain label in no group.
    description: z.string().default(''),
    /** The group the label is in; `null` for a label in none. */
    parent_id: uuidSchema.nullable().default(null),
    /** A group holds labels and is never put on an issue. */
    is_group: z.boolean().default(false),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  team: z.object({
    id,
    workspace_id: uuidSchema,
    name: z.string(),
    default_project_id: uuidSchema,
    // Teams from before public teams and sub-teams (#715) are private and have no parent.
    access: teamAccessSchema.default('private'),
    /** The parent of a sub-team, `null` for a top-level team. */
    parent_id: uuidSchema.nullable().default(null),
    /** Cycles (docs/product/cycles.md): off until an owner turns them on in team settings. */
    cycles_enabled: z.boolean(),
    cycle_length_weeks: cycleLengthWeeksSchema,
    /** 0 is Sunday … 6 Saturday. */
    cycle_start_weekday: cycleStartWeekdaySchema,
    /** The owner who last changed the cycle settings, `null` before the first change. */
    cycle_settings_by: uuidSchema.nullable(),
    // A row without these two, from a server before them, has no cooldown and adds nothing by itself.
    cycle_cooldown_weeks: cycleCooldownWeeksSchema.default(0),
    cycle_auto_add: z.boolean().default(false),
    /** Which estimates the team's issues take; `none` is off. A row from a server before estimates reads as off. */
    estimate_scale: estimateScaleSchema.default('none'),
    // Triage and SLA rules (#708). A row without the keys, from before them, reads as off.
    triage_enabled: z.boolean().default(false),
    sla_urgent_hours: z.int().positive().nullable().default(null),
    sla_high_hours: z.int().positive().nullable().default(null),
    sla_medium_hours: z.int().positive().nullable().default(null),
    sla_low_hours: z.int().positive().nullable().default(null),
    // The lifecycle automations (#697); null while off. A row without the key, from before them, reads as off.
    auto_close_months: lifecycleMonthsSchema.nullable().default(null),
    auto_archive_months: lifecycleMonthsSchema.nullable().default(null),
    lifecycle_settings_by: uuidSchema.nullable().default(null),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  team_member: z.object({ id, team_id: uuidSchema, user_id: uuidSchema, created_at: timestampSchema }),
  // A team's workflow statuses (#714). `color` null draws the category's own; `position` orders them inside it.
  team_status: z.object({
    id,
    workspace_id: uuidSchema,
    team_id: uuidSchema,
    category: issueStatusSchema,
    name: z.string(),
    color: labelColorSchema.nullable(),
    position: z.int(),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  /** `starts_on` and `ends_on` are whole days in UTC; the end day belongs to the cycle. */
  cycle: z.object({
    id,
    workspace_id: uuidSchema,
    team_id: uuidSchema,
    number: z.int().positive(),
    name: z.string().nullable(),
    starts_on: dateSchema,
    ends_on: dateSchema,
    /** Markdown. A row without it, from a server before it, has none. */
    description: z.string().default(''),
    created_at: timestampSchema,
  }),
  /** Not `next_issue_number`. */
  project: z.object({
    id,
    workspace_id: uuidSchema,
    team_id: uuidSchema,
    name: z.string(),
    prefix: z.string(),
    access: projectAccessSchema,
    archived_at: timestampSchema.nullable(),
    // The overview. A row without these keys, from a server before them, reads as a project nobody filled in.
    /** Markdown. */
    description: z.string().default(''),
    /** A name of `projectIconSchema`; a name this build doesn't know draws the default icon. */
    icon: z.string().nullable().default(null),
    color: labelColorSchema.nullable().default(null),
    status: projectStatusSchema.default('backlog'),
    priority: issuePrioritySchema.default('none'),
    lead_id: uuidSchema.nullable().default(null),
    start_date: dateSchema.nullable().default(null),
    target_date: dateSchema.nullable().default(null),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  project_member: z.object({ id, project_id: uuidSchema, user_id: uuidSchema, created_at: timestampSchema }),
  /** A step of a project. Its progress is its issues', which the client counts. */
  milestone: z.object({
    id,
    workspace_id: uuidSchema,
    project_id: uuidSchema,
    name: z.string(),
    /** Markdown. A row without it, from a server before it, has none. */
    description: z.string().default(''),
    target_date: dateSchema.nullable(),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  /** A status report on a project, with how it is going. The newest one is the project's health. */
  project_update: z.object({
    id,
    workspace_id: uuidSchema,
    project_id: uuidSchema,
    author_id: uuidSchema,
    health: projectHealthSchema,
    body: z.string(),
    edited_at: timestampSchema.nullable(),
    created_at: timestampSchema,
  }),
  // Initiatives (#709). The initiative and its updates are in the workspace scope; `initiative_project` is in the
  // scope of its project, so the projects of an initiative, and everything counted from them, are only what the
  // person can see.
  initiative: z.object({
    id,
    workspace_id: uuidSchema,
    name: z.string(),
    /** Markdown. */
    description: z.string(),
    /** A name of `projectIconSchema`; a name this build doesn't know draws the default icon. */
    icon: z.string().nullable(),
    color: labelColorSchema.nullable(),
    status: initiativeStatusSchema,
    owner_id: uuidSchema.nullable(),
    creator_id: uuidSchema,
    target_date: dateSchema.nullable(),
    /** The initiative this one is part of (#810); a row without the key, from a server before it, has none. */
    parent_id: uuidSchema.nullable().default(null),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  initiative_project: z.object({
    id,
    workspace_id: uuidSchema,
    initiative_id: uuidSchema,
    project_id: uuidSchema,
    created_at: timestampSchema,
  }),
  /** A status report on an initiative, like a project's. The newest one is the initiative's health. */
  initiative_update: z.object({
    id,
    workspace_id: uuidSchema,
    initiative_id: uuidSchema,
    author_id: uuidSchema,
    health: projectHealthSchema,
    body: z.string(),
    edited_at: timestampSchema.nullable(),
    created_at: timestampSchema,
  }),
  /** A comment on a project update (#775), flat: in the project of the update. */
  project_update_comment: z.object({
    id,
    workspace_id: uuidSchema,
    project_id: uuidSchema,
    project_update_id: uuidSchema,
    author_id: uuidSchema,
    body: z.string(),
    edited_at: timestampSchema.nullable(),
    created_at: timestampSchema,
  }),
  /** One person's one emoji on a project update, or, with `comment_id`, on a comment of it (#775). */
  project_update_reaction: z.object({
    id,
    workspace_id: uuidSchema,
    project_id: uuidSchema,
    project_update_id: uuidSchema,
    comment_id: uuidSchema.nullable(),
    user_id: uuidSchema,
    emoji: z.string(),
    created_at: timestampSchema,
  }),
  issue: z.object({
    id,
    project_id: uuidSchema,
    number: z.int().positive(),
    title: z.string(),
    description: z.string(),
    description_version: z.int().nonnegative(),
    status: issueStatusSchema,
    /** The team's status inside the category `status` (#714). A row from a server before it has none. */
    status_id: uuidSchema.nullable().default(null),
    priority: issuePrioritySchema,
    assignee_id: uuidSchema.nullable(),
    creator_id: uuidSchema,
    parent_id: uuidSchema.nullable(),
    due_date: dateSchema.nullable(),
    /** The issue's cycle, in the team that owns its project (docs/product/cycles.md, P2). */
    cycle_id: uuidSchema.nullable(),
    /** The issue's milestone, one of its project's. */
    milestone_id: uuidSchema.nullable().default(null),
    /** The issue's size, on its team's `estimate_scale`. */
    estimate: z.int().positive().nullable().default(null),
    /** When the issue was last set to Done; `null` while it is in any other status. Written by the database. */
    completed_at: timestampSchema.nullable().default(null),
    /** The SLA of the issue (#708), all `null` without one. See `slaAfter` and `slaStateOf`. */
    sla_started_at: timestampSchema.nullable().default(null),
    sla_breaches_at: timestampSchema.nullable().default(null),
    sla_completed_at: timestampSchema.nullable().default(null),
    /** An issue in triage is out of the queue until then. */
    snoozed_until: timestampSchema.nullable().default(null),
    /** Set while the issue is archived (#697). A row without the key reads as not archived. */
    archived_at: timestampSchema.nullable().default(null),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  issue_alias: z.object({
    id,
    issue_id: uuidSchema,
    project_id: uuidSchema,
    number: z.int().positive(),
    created_at: timestampSchema,
  }),
  issue_label: z.object({ id, issue_id: uuidSchema, label_id: uuidSchema, created_at: timestampSchema }),
  /**
   * A relation between two issues (P15): `issue_id` blocks, or is a duplicate of, `related_issue_id`; `related` is
   * stored once, in id order. Delivered only to people who can see both issues.
   */
  issue_relation: z.object({
    id,
    workspace_id: uuidSchema,
    issue_id: uuidSchema,
    related_issue_id: uuidSchema,
    type: issueRelationTypeSchema,
    created_by: uuidSchema,
    created_at: timestampSchema,
  }),
  comment: z.object({
    id,
    issue_id: uuidSchema,
    author_id: uuidSchema,
    body: z.string(),
    edited_at: timestampSchema.nullable(),
    created_at: timestampSchema,
    // Threads (#695): a reply names the first comment of its thread, which may since be deleted. Only that first comment
    // is resolved. A row without the keys, from a server before them, is a thread of its own and open.
    parent_id: uuidSchema.nullable().default(null),
    resolved_at: timestampSchema.nullable().default(null),
    resolved_by: uuidSchema.nullable().default(null),
    /** The GitHub login that wrote it, for a comment brought over by issue sync whose writer is not a member here. */
    external_author: z.string().nullable().default(null),
  }),
  /** One person's one emoji on a comment, or, with `comment_id` `null`, on the issue's description (#695). */
  reaction: z.object({
    id,
    issue_id: uuidSchema,
    comment_id: uuidSchema.nullable(),
    user_id: uuidSchema,
    emoji: z.string(),
    created_at: timestampSchema,
  }),
  activity_event: z.object({
    id,
    issue_id: uuidSchema,
    actor_id: uuidSchema,
    kind: activityEventKindSchema,
    /** Old and new values, per `kind` (data model). Never names another project. */
    data: z.record(z.string(), z.unknown()),
    comment_id: uuidSchema.nullable(),
    created_at: timestampSchema,
  }),
  activity_event_ref: z.object({
    id,
    activity_event_id: uuidSchema,
    side: activityEventRefSideSchema,
    project_id: uuidSchema,
    number: z.int().positive(),
  }),
  assignment_marker: z.object({
    id,
    issue_id: uuidSchema,
    user_id: uuidSchema,
    assigned_at: timestampSchema,
    assignment_seen_at: timestampSchema.nullable(),
  }),
  saved_view: z.object({
    id,
    user_id: uuidSchema,
    workspace_id: uuidSchema,
    name: z.string(),
    scope: savedViewScopeSchema,
    project_id: uuidSchema.nullable(),
    team_id: uuidSchema.nullable(),
    // The team the view is shared with (P5, #444); null while it is personal. A row without the key, from a server
    // before it, reads as personal.
    shared_with_team_id: uuidSchema.nullable().default(null),
    // A response: a shape this build doesn't know reads as no filters rather than failing the pull.
    filters: z.union([issueFilterSchema, z.object(legacySavedViewFiltersSchema.shape)]),
    layout: savedViewLayoutSchema,
    // Grouping, ordering and properties (#694); null is the default. A row without the key, from a server before it, or
    // with a shape this build doesn't know, reads as the default too.
    display: displayOptionsSchema.nullable().default(null).catch(null),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  // A dashboard of Insights (#777): personal (user scope) until it is shared with a team (team scope), as a saved view.
  dashboard: z.object({
    id,
    workspace_id: uuidSchema,
    /** Who made it: the only one who changes it. */
    user_id: uuidSchema,
    name: z.string(),
    shared_with_team_id: uuidSchema.nullable(),
    charts: z.array(z.string()),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  // Notifications (P7 to P11): all three are in the user scope, so only their owner receives them. Not on the wire:
  // `notification.emailed_at`, the server's own record of the email digest.
  /**
   * One line of the Inbox. `data` is small and per `type`: `{ from, to }` for `status_changed`. Delivered only while
   * the person can see the issue (P8). `read_at` is `null` while it is unread.
   */
  notification: z.object({
    id,
    workspace_id: uuidSchema,
    user_id: uuidSchema,
    /** `null` only in a client's copy, for a row that came as a `page_notification` (#810). */
    issue_id: uuidSchema.nullable(),
    /** The subject of a `page_notification`; the server leaves both out of a `notification`. */
    initiative_id: uuidSchema.nullish(),
    document_id: uuidSchema.nullish(),
    type: notificationTypeSchema,
    actor_id: uuidSchema,
    comment_id: uuidSchema.nullable(),
    data: z.record(z.string(), z.unknown()),
    read_at: timestampSchema.nullable(),
    /** While it is in the future the Inbox leaves the row out. Once it passed, the row is ordered by it (#704). */
    snoozed_until: timestampSchema.nullable().default(null),
    /** Set while the person has it in the archive: the Inbox leaves it out. An older server sends no key. */
    archived_at: timestampSchema.nullable().default(null),
    created_at: timestampSchema,
  }),
  /**
   * A notification about an initiative or a document (#810), in the person's user scope; a document's also in the scope
   * of its place. A client keeps it as a `notification` with `issue_id: null` (`asNotificationChanges`).
   */
  page_notification: z.object({
    id,
    workspace_id: uuidSchema,
    user_id: uuidSchema,
    initiative_id: uuidSchema.nullable(),
    document_id: uuidSchema.nullable(),
    type: notificationTypeSchema,
    actor_id: uuidSchema,
    /** A comment of the document, or the initiative's update. */
    comment_id: uuidSchema.nullable(),
    data: z.record(z.string(), z.unknown()),
    read_at: timestampSchema.nullable(),
    snoozed_until: timestampSchema.nullable(),
    archived_at: timestampSchema.nullable().default(null),
    created_at: timestampSchema,
  }),
  /**
   * A manual subscribe or unsubscribe of one person to one initiative or document (#810), as `issue_subscription` is for
   * an issue.
   */
  page_subscription: z.object({
    id,
    workspace_id: uuidSchema,
    user_id: uuidSchema,
    initiative_id: uuidSchema.nullable(),
    document_id: uuidSchema.nullable(),
    subscribed: z.boolean(),
    created_at: timestampSchema,
  }),
  /**
   * The person's reminder on an issue (#704): at `remind_at` the server makes a `reminder` notification and removes the
   * row. At most one per person and issue. Delivered only while the person can see the issue.
   */
  issue_reminder: z.object({
    id,
    workspace_id: uuidSchema,
    user_id: uuidSchema,
    issue_id: uuidSchema,
    remind_at: timestampSchema,
    created_at: timestampSchema,
  }),
  /**
   * A manual choice about an issue: `true` is a subscribe, `false` an unsubscribe, which wins over subscribing
   * automatically (P7). No row means the automatic rules decide. Delivered only while the person can see the issue.
   */
  issue_subscription: z.object({
    id,
    user_id: uuidSchema,
    issue_id: uuidSchema,
    subscribed: z.boolean(),
    created_at: timestampSchema,
  }),
  /** The two switches of one person for one type, in one workspace. No row means the defaults of P11. */
  notification_preference: z.object({
    id,
    workspace_id: uuidSchema,
    user_id: uuidSchema,
    type: notificationTypeSchema,
    in_app: z.boolean(),
    email: z.boolean(),
  }),
  // The collapsed groups of the issue lists (#449, P6): one row per person and status they closed or opened, in the user
  // scope. No row means the default (`isGroupCollapsed`). One setting for every list of the person.
  /** Whether the person closed (`true`) or opened (`false`) the group of one status, in every list. */
  group_collapse: z.object({
    id,
    workspace_id: uuidSchema,
    user_id: uuidSchema,
    status: issueStatusSchema,
    collapsed: z.boolean(),
  }),
  // The favorites of a person (#699), in the user scope: only the kind and the id of what they chose. A client shows one
  // while its target is in the local copy.
  favorite: z.object({
    id,
    workspace_id: uuidSchema,
    user_id: uuidSchema,
    kind: favoriteKindSchema,
    target_id: uuidSchema,
    /** The place in the person's list, from 1 (`compareFavorites`). */
    position: z.number().int(),
  }),
  // The GitHub integration (#693). Both are written by the server alone.
  /**
   * A pull request or commit linked to an issue, in the issue's project scope. `number` is a pull request's, `sha` a
   * commit's; `branch` is the pull request's head branch or the branch the commit was pushed to.
   */
  issue_git_link: z.object({
    id,
    workspace_id: uuidSchema,
    issue_id: uuidSchema,
    kind: gitLinkKindSchema,
    relation: gitLinkRelationSchema,
    repository: z.string(),
    number: z.int().positive().nullable(),
    sha: z.string().nullable(),
    title: z.string(),
    url: z.string(),
    state: gitLinkStateSchema,
    author: z.string().nullable(),
    branch: z.string().nullable(),
    /** What the reviews of a pull request say, and its CI checks. Only the GitHub App reads them; `null` otherwise. */
    review: gitReviewStateSchema.nullable().default(null),
    checks: gitChecksStateSchema.nullable().default(null),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  /** The GitHub issue an issue is synced with (docs/guides/github-app.md), in the issue's project scope. */
  issue_github: z.object({
    id,
    workspace_id: uuidSchema,
    issue_id: uuidSchema,
    repository: z.string(),
    number: z.int().positive(),
    url: z.string(),
    /** Who opened it on GitHub, or `null` when Thrustq did. */
    author: z.string().nullable(),
    /** Changes made here reach GitHub too. */
    two_way: z.boolean(),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  /** The workspace's branch name format. No row means `DEFAULT_GIT_BRANCH_FORMAT`. */
  git_settings: z.object({
    id,
    workspace_id: uuidSchema,
    branch_format: z.string(),
  }),
  // Issue templates (#703). Workspace scope without a team or project, team scope with a team only, project scope when
  // the template names a project.
  issue_template: z.object({
    id,
    workspace_id: uuidSchema,
    team_id: uuidSchema.nullable(),
    name: z.string(),
    title: z.string(),
    description: z.string(),
    status: issueStatusSchema.nullable(),
    /** The team's status inside `status` (#775). A row from a server before it has none. */
    status_id: uuidSchema.nullable().default(null),
    priority: issuePrioritySchema.nullable(),
    assignee_id: uuidSchema.nullable(),
    label_ids: z.array(uuidSchema),
    project_id: uuidSchema.nullable(),
    due_in_days: z.int().nullable(),
    estimate: z.int().nullable(),
    sub_issues: z.array(templateSubIssueRowSchema),
    /** The schedule of a repeating template; all `null` for one that doesn't repeat. */
    repeat_unit: repeatUnitSchema.nullable(),
    repeat_every: z.int().nullable(),
    repeat_from: dateSchema.nullable(),
    /** The day of the next issue the job makes. */
    repeat_next: dateSchema.nullable(),
    /** The day of the last one, kept when the schedule is changed or removed. */
    repeat_last: dateSchema.nullable(),
    /** Whom the job makes the issues as: who last saved the schedule. */
    repeat_by: uuidSchema.nullable(),
    created_by: uuidSchema,
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  // Documents (#710). In the project scope when the document is a project's, the team scope when it is a team's, else
  // the workspace scope. One in the trash is in none. Its comments follow it.
  document: z.object({
    id,
    workspace_id: uuidSchema,
    team_id: uuidSchema.nullable(),
    project_id: uuidSchema.nullable(),
    /** A document of the same place. */
    parent_id: uuidSchema.nullable(),
    title: z.string(),
    /** Markdown. */
    content: z.string(),
    /** +1 on every change of `content` (`document.set_content`). */
    content_version: z.int().nonnegative(),
    creator_id: uuidSchema,
    /** Who changed the title or the text last. */
    updated_by: uuidSchema,
    /** A name of `projectIconSchema`; a name this build doesn't know draws the default icon. */
    icon: z.string().nullable(),
    /** The colour of the icon. Null draws the default. */
    color: labelColorSchema.nullable(),
    /** One entry per person and emoji, in the order they were added. */
    reactions: z.array(z.object({ emoji: z.string(), user_id: uuidSchema })),
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
  document_comment: z.object({
    id,
    workspace_id: uuidSchema,
    document_id: uuidSchema,
    /** The first comment of the thread this one replies in, which may since be deleted. */
    parent_id: uuidSchema.nullable(),
    author_id: uuidSchema,
    body: z.string(),
    /** One entry per person and emoji, in the order they were added. */
    reactions: z.array(z.object({ emoji: z.string(), user_id: uuidSchema })),
    edited_at: timestampSchema.nullable(),
    resolved_at: timestampSchema.nullable(),
    resolved_by: uuidSchema.nullable(),
    created_at: timestampSchema,
  }),
  /** A starting point for a new document (#810): of the workspace (`team_id` null) or of one team. */
  document_template: z.object({
    id,
    workspace_id: uuidSchema,
    team_id: uuidSchema.nullable(),
    name: z.string(),
    title: z.string(),
    content: z.string(),
    /** As a document's: a name of `projectIconSchema`. */
    icon: z.string().nullable(),
    color: labelColorSchema.nullable(),
    created_by: uuidSchema,
    created_at: timestampSchema,
    updated_at: timestampSchema,
  }),
} as const;

export type SyncEntity = keyof typeof syncRowSchemas;
export type SyncRow<E extends SyncEntity = SyncEntity> = z.infer<(typeof syncRowSchemas)[E]>;

/** The synced entities in snapshot order. */
export const syncEntities = Object.keys(syncRowSchemas) as SyncEntity[];
export const syncEntitySchema = z.enum(syncEntities as [SyncEntity, ...SyncEntity[]]);

/** What a change does to a row: the `op` of a pull's `changes` and of the server's change log. */
export const syncChangeOpSchema = z.enum(['upsert', 'delete']);
export type SyncChangeOp = z.infer<typeof syncChangeOpSchema>;

function upsertSchema<E extends SyncEntity>(entity: E) {
  return z.object({
    entity: z.literal(entity),
    id: uuidSchema,
    op: z.literal(syncChangeOpSchema.enum.upsert),
    row: syncRowSchemas[entity],
  });
}

const upserts = syncEntities.map(upsertSchema) as unknown as {
  [E in SyncEntity]: ReturnType<typeof upsertSchema<E>>;
}[SyncEntity][];

/** `upsert`: insert or replace the whole row. `row.id` equals `id`. */
export const syncUpsertSchema = z
  .discriminatedUnion('entity', upserts as [(typeof upserts)[number], ...(typeof upserts)[number][]])
  .refine((change) => change.row.id === change.id, { message: 'row.id must equal id', path: ['row', 'id'] });

/** `delete`: remove the row if present. A delete of an issue also removes every row under it. */
export const syncDeleteSchema = z.object({
  entity: syncEntitySchema,
  id: uuidSchema,
  op: z.literal(syncChangeOpSchema.enum.delete),
});

/** One element of a pull's `changes`. */
export const syncChangeSchema = z.discriminatedUnion('op', [syncDeleteSchema, syncUpsertSchema]);
export type SyncChange = z.infer<typeof syncChangeSchema>;
