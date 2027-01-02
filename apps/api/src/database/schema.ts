import {
  type ActivityEventKind,
  type ActivityEventRefSide,
  API_TOKEN_NAME_MAX_LENGTH,
  type ApiTokenScope,
  type ApnsEnvironment,
  ATTACHMENT_CONTENT_TYPES,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_NAME_MAX_LENGTH,
  type AttachmentContentType,
  activityEventKindSchema,
  activityEventRefSideSchema,
  apiTokenScopeSchema,
  apnsEnvironmentSchema,
  appliedResultSchema,
  CYCLE_COOLDOWN_WEEKS_MAX,
  CYCLE_DEFAULT_LENGTH_WEEKS,
  CYCLE_DEFAULT_START_WEEKDAY,
  CYCLE_LENGTH_WEEKS_MAX,
  CYCLE_LENGTH_WEEKS_MIN,
  type DisplayOptions,
  type DocumentReaction,
  ESTIMATE_MAX,
  type EstimateScale,
  estimateScaleSchema,
  type FavoriteKind,
  favoriteKindSchema,
  GIT_BRANCH_FORMAT_MAX_LENGTH,
  type GitAutomation,
  type GitChecksState,
  type GithubSyncDirection,
  type GitLinkKind,
  type GitLinkRelation,
  type GitLinkState,
  type GitReviewState,
  gitChecksStateSchema,
  githubSyncDirectionSchema,
  gitLinkKindSchema,
  gitLinkRelationSchema,
  gitLinkStateSchema,
  gitReviewStateSchema,
  type InitiativeStatus,
  type InvitationKind,
  ISSUE_NOTIFICATION_TYPES,
  ISSUE_TITLE_MAX_LENGTH,
  type IssuePriority,
  type IssueRelationType,
  type IssueStatus,
  initiativeStatusSchema,
  invitationKindSchema,
  issuePrioritySchema,
  issueRelationTypeSchema,
  issueStatusSchema,
  LABEL_DESCRIPTION_MAX_LENGTH,
  type LabelColor,
  LIFECYCLE_MONTHS,
  type LifecycleMonths,
  labelColorSchema,
  MARKDOWN_MAX_LENGTH,
  NAME_MAX_LENGTH,
  type NotificationType,
  notificationTypeSchema,
  PAGE_NOTIFICATION_TYPES,
  PICTURE_MAX_BYTES,
  PICTURE_TYPES,
  type PictureType,
  PROJECT_PREFIX_PATTERN,
  type ProjectAccess,
  type ProjectHealth,
  type ProjectIcon,
  type ProjectStatus,
  PUSH_DEVICE_TOKEN_MAX_LENGTH,
  PUSH_ENDPOINT_MAX_LENGTH,
  type PushDevicePlatform,
  projectAccessSchema,
  projectHealthSchema,
  projectIconSchema,
  projectStatusSchema,
  pushDevicePlatformSchema,
  REACTION_EMOJI_MAX_LENGTH,
  type RepeatUnit,
  rejectedResultSchema,
  repeatUnitSchema,
  type SavedViewFilters,
  type SavedViewLayout,
  type SavedViewScope,
  SLA_HOURS_MAX,
  type SyncChangeOp,
  type SyncEntity,
  savedViewLayoutSchema,
  savedViewScopeSchema,
  syncChangeOpSchema,
  syncEntities,
  TEAM_STATUS_NAME_MAX,
  TEMPLATE_DUE_IN_DAYS_MAX,
  TEMPLATE_REPEAT_EVERY_MAX,
  TEMPLATE_SUB_ISSUE_LIMIT,
  type TeamAccess,
  type TemplateSubIssue,
  teamAccessSchema,
  WEBHOOK_DISABLED_REASON_MAX_LENGTH,
  WEBHOOK_URL_MAX_LENGTH,
  type WebhookDeliveryEvent,
  type WebhookDeliveryOrigin,
  type WebhookEvent,
  type WebhookFormat,
  WORKSPACE_SLUG_PATTERN,
  type WorkspaceRole,
  webhookDeliveryEventSchema,
  webhookDeliveryOriginSchema,
  webhookEventSchema,
  webhookFormatSchema,
  workflowStatusSchema,
  workspaceRoleSchema,
} from '@thrustq/shared';
import {
  type ImportContainer,
  type ImportErrorCode,
  type ImportPreview,
  type ImportProgress,
  type ImportReport,
  type ImportSourceKind,
  type ImportStatus,
  importSourceSchema,
  importStatusSchema,
  type StartDataImport,
} from '@thrustq/shared/data-import';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  type PgTableExtraConfigValue,
  pgTable,
  pgView,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { GithubSnapshot, LocalSnapshot } from '../github-app/github-merge.js';

// Every table of the API. drizzle-kit reads this file to generate migrations (see drizzle.config.ts).
// Columns are camelCase here and snake_case in the database (`casing: 'snake_case'`).
// docs/architecture/data-model.md is the specification.
//
// Drizzle can't express two things, so they are hand-written SQL in the migrations (0001):
// - `team_default_project_fk` is DEFERRABLE INITIALLY DEFERRED. A migration that recreates it must say so again.
// - Triggers keep `project.prefix` fixed (D15) and the Triage project public and not archived (D21).

/** UUID v7. A named mutation passes the client's `id`; otherwise the database makes one. */
const id = () => uuid().primaryKey().default(sql`uuidv7()`);

const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

/** Raw bytes. node-postgres reads `bytea` as a `Buffer` and writes a `Buffer` as `bytea`. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** The write time of the transaction as text, or null while it has inserted nothing with `writeTime`. */
export const writeTimeSoFar = sql<string | null>`nullif(current_setting('thrustq.written_at', true), '')`;

/**
 * The time of `created_at` for what a person reads in order: an issue's comments, its Activity and the notifications of
 * both. Not `now()`, the start of the transaction: the clock is read at the transaction's first insert of one of them,
 * and the rest of the transaction gets the same time (the webhooks take entries with one `created_at` to be of one
 * write). Every such write holds the issue's row lock by then, so for one issue these times follow the order in which
 * the writes were applied. Drizzle adds it to its own inserts; an `insert` written in SQL names it itself.
 */
export const writeTime = sql`coalesce(
  ${writeTimeSoFar},
  set_config('thrustq.written_at', clock_timestamp()::text, true))::timestamptz`;

const writtenAt = () => createdAt().$defaultFn(() => writeTime);

/** Set on insert by the default, and by Drizzle on every `update()`. */
const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => sql`now()`);

// Check constraints can't take parameters, so the constant values are written into the SQL.
const literal = (value: string) => sql.raw(`'${value.replaceAll("'", "''")}'`);

const isOneOf = (column: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${column} in (${sql.join(values.map(literal), sql`, `)})`;

const matches = (column: AnyPgColumn, pattern: RegExp): SQL => sql`${column} ~ ${literal(pattern.source)}`;

const trimmed = (column: AnyPgColumn): SQL => sql`btrim(${column}, E' \\t\\n\\r')`;

const number = (value: number) => sql.raw(String(value));

/** 1 to `max` characters after trimming. Passes when the column is null. */
const hasTrimmedLength = (column: AnyPgColumn, max: number): SQL =>
  sql`char_length(${trimmed(column)}) between 1 and ${number(max)}`;

const isName = (column: AnyPgColumn): SQL => hasTrimmedLength(column, NAME_MAX_LENGTH);

const isAtMost = (column: AnyPgColumn, max: number): SQL => sql`char_length(${column}) <= ${number(max)}`;

/**
 * An avatar or a workspace logo (#700). Small (`PICTURE_MAX_BYTES`), and only the three formats whose bytes are
 * checked on upload. A new upload is a new row with a new id, so what an address shows never changes; the old row is
 * deleted in the same transaction.
 */
export const picture = pgTable(
  'picture',
  {
    id: id(),
    contentType: text().$type<PictureType>().notNull(),
    data: bytea().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('picture_content_type_check', isOneOf(t.contentType, PICTURE_TYPES)),
    check('picture_size_check', sql`octet_length(${t.data}) <= ${number(PICTURE_MAX_BYTES)}`),
  ],
);

/** A person's account. Not tied to a workspace (D13). */
export const user = pgTable(
  'user',
  {
    id: id(),
    /** Stored trimmed and lowercased: the writer does that. */
    email: text().notNull(),
    name: text(),
    /** The person's picture (#700). */
    avatarId: uuid().references(() => picture.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('user_email_unique').on(t.email), check('user_name_check', isName(t.name))],
);

export const workspace = pgTable(
  'workspace',
  {
    id: id(),
    name: text().notNull(),
    /** The `{workspace}` part of URLs. Never changes. */
    slug: text().notNull(),
    /** The workspace's logo (#700). */
    logoId: uuid().references(() => picture.id, { onDelete: 'set null' }),
    /** When an owner's deletion takes effect (#700). The cleanup job then removes the workspace and all its data. */
    deleteAfter: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('workspace_slug_unique').on(t.slug),
    check('workspace_name_check', isName(t.name)),
    check('workspace_slug_check', matches(t.slug, WORKSPACE_SLUG_PATTERN)),
  ],
);

/**
 * Who is in a workspace, and their role. A row with `removedAt` set is a former member.
 * At least one current owner per workspace (D10) is a service rule.
 */
export const workspaceMember = pgTable(
  'workspace_member',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    role: text().$type<WorkspaceRole>().notNull(),
    removedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('workspace_member_workspace_id_user_id_unique').on(t.workspaceId, t.userId),
    index('workspace_member_user_id_current_idx').on(t.userId).where(sql`${t.removedAt} is null`),
    check('workspace_member_role_check', isOneOf(t.role, workspaceRoleSchema.options)),
  ],
);

/**
 * A team and its Triage project (`defaultProjectId`) are inserted in one transaction, the team first: the foreign
 * key to the project is only checked at commit.
 */
export const team = pgTable(
  'team',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    defaultProjectId: uuid().notNull(),
    /** Who sees it besides the owners: its members (`private`), or also every member who is not a guest (`public`). */
    access: text().$type<TeamAccess>().notNull().default('private'),
    /** The parent of a sub-team. One level, a service rule (docs/architecture/permissions.md). */
    parentId: uuid(),
    /** Cycles (docs/product/cycles.md, P1). Off until an owner turns them on: `team.set_cycle_settings`. */
    cyclesEnabled: boolean().notNull().default(false),
    cycleLengthWeeks: smallint().notNull().default(CYCLE_DEFAULT_LENGTH_WEEKS),
    /** 0 is Sunday … 6 Saturday, as `extract(dow …)`. */
    cycleStartWeekday: smallint().notNull().default(CYCLE_DEFAULT_START_WEEKDAY),
    /** Weeks without a cycle after each one. */
    cycleCooldownWeeks: smallint().notNull().default(0),
    /** An issue that gets an active status joins the running cycle. */
    cycleAutoAdd: boolean().notNull().default(false),
    /** The owner who last changed the cycle settings: the person named by a rollover's Activity entry (P3). */
    cycleSettingsBy: uuid().references(() => user.id, { onDelete: 'restrict' }),
    /** Which estimates the team's issues take; `none` is off: `team.set_estimate_scale`. */
    estimateScale: text().$type<EstimateScale>().notNull().default('none'),
    /** Issues from people outside the team and from integrations wait in triage (`team.set_triage`). */
    triageEnabled: boolean().notNull().default(false),
    /** The SLA rules, hours by priority; null is none (`team.set_sla_rules`). */
    slaUrgentHours: integer(),
    slaHighHours: integer(),
    slaMediumHours: integer(),
    slaLowHours: integer(),
    /** Close open issues after this many months without activity; null is off (`team.set_lifecycle_settings`). */
    autoCloseMonths: smallint().$type<LifecycleMonths>(),
    /** Archive closed issues after this many months without activity; null is off. */
    autoArchiveMonths: smallint().$type<LifecycleMonths>(),
    /** The owner who last changed them: the actor of the job's Activity entries. */
    lifecycleSettingsBy: uuid().references(() => user.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('team_default_project_id_unique').on(t.defaultProjectId),
    check(
      'team_cycle_length_weeks_check',
      sql`${t.cycleLengthWeeks} between ${number(CYCLE_LENGTH_WEEKS_MIN)} and ${number(CYCLE_LENGTH_WEEKS_MAX)}`,
    ),
    check('team_cycle_start_weekday_check', sql`${t.cycleStartWeekday} between 0 and 6`),
    check(
      'team_cycle_cooldown_weeks_check',
      sql`${t.cycleCooldownWeeks} between 0 and ${number(CYCLE_COOLDOWN_WEEKS_MAX)}`,
    ),
    check('team_auto_close_months_check', sql`${t.autoCloseMonths} in (${sql.raw(LIFECYCLE_MONTHS.join(', '))})`),
    check('team_auto_archive_months_check', sql`${t.autoArchiveMonths} in (${sql.raw(LIFECYCLE_MONTHS.join(', '))})`),
    // The target of the composite foreign key that keeps a project in its team's workspace.
    unique('team_id_workspace_id_unique').on(t.id, t.workspaceId),
    // The Triage project belongs to this team. Deferred in the migration.
    foreignKey({
      name: 'team_default_project_fk',
      columns: [t.defaultProjectId, t.id],
      foreignColumns: [project.id, project.teamId],
    }).onDelete('restrict'),
    index('team_workspace_id_idx').on(t.workspaceId),
    check('team_name_check', isName(t.name)),
    check('team_access_check', isOneOf(t.access, teamAccessSchema.options)),
    // A parent is a team of the same workspace.
    foreignKey({
      name: 'team_parent_fk',
      columns: [t.parentId, t.workspaceId],
      foreignColumns: [t.id, t.workspaceId],
    }).onDelete('restrict'),
    check('team_parent_check', sql`${t.parentId} <> ${t.id}`),
    index('team_parent_id_idx').on(t.parentId),
    check('team_estimate_scale_check', isOneOf(t.estimateScale, estimateScaleSchema.options)),
    check(
      'team_sla_hours_check',
      sql`least(${t.slaUrgentHours}, ${t.slaHighHours}, ${t.slaMediumHours}, ${t.slaLowHours}) >= 1 and greatest(${t.slaUrgentHours}, ${t.slaHighHours}, ${t.slaMediumHours}, ${t.slaLowHours}) <= ${number(SLA_HOURS_MAX)}`,
    ),
  ],
);

export const teamMember = pgTable(
  'team_member',
  {
    id: id(),
    teamId: uuid()
      .notNull()
      .references(() => team.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('team_member_team_id_user_id_unique').on(t.teamId, t.userId),
    index('team_member_user_id_idx').on(t.userId),
  ],
);

/**
 * A team's workflow statuses (#714, docs/product/statuses.md). Every team has at least one in each category: the
 * `team_default_statuses` trigger writes the first six, and `team_status.delete` keeps the last one.
 */
export const teamStatus = pgTable(
  'team_status',
  {
    id: id(),
    /** Copied from the team, for the change log. */
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    teamId: uuid().notNull(),
    category: text().$type<IssueStatus>().notNull(),
    name: text().notNull(),
    /** Null draws the category's own color. */
    color: text().$type<LabelColor>(),
    /** The order inside the category. */
    position: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('team_status_workspace_id_idx').on(t.workspaceId),
    foreignKey({
      name: 'team_status_team_fk',
      columns: [t.teamId, t.workspaceId],
      foreignColumns: [team.id, team.workspaceId],
    }).onDelete('cascade'),
    uniqueIndex('team_status_team_id_lower_name_unique').on(t.teamId, sql`lower(${t.name})`),
    check('team_status_category_check', isOneOf(t.category, issueStatusSchema.options)),
    check('team_status_name_check', hasTrimmedLength(t.name, TEAM_STATUS_NAME_MAX)),
    check('team_status_color_check', isOneOf(t.color, labelColorSchema.options)),
  ],
);

/**
 * A team's cycle (docs/product/cycles.md, P1). `number` counts per team from 1 and never changes, so "Cycle 5" stays
 * Cycle 5 when the dates of a cycle that has not started are laid out again. `starts_on` and `ends_on` are whole days in
 * UTC and `ends_on` belongs to the cycle. Rows are created and removed only by the cycle service; issues join a cycle
 * with `issue.cycle_id` (#421).
 */
export const cycle = pgTable(
  'cycle',
  {
    id: id(),
    /** Copied from the team, for the change log. */
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    teamId: uuid().notNull(),
    number: integer().notNull(),
    /** Optional. Without one a cycle is shown as "Cycle {number}". */
    name: text(),
    startsOn: date({ mode: 'string' }).notNull(),
    endsOn: date({ mode: 'string' }).notNull(),
    /** Markdown: what the cycle is for. */
    description: text().notNull().default(''),
    /** An owner set the dates by hand: the layout keeps them and only moves them on to stay after the cycle before. */
    datesManual: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index('cycle_workspace_id_idx').on(t.workspaceId),
    unique('cycle_team_id_number_unique').on(t.teamId, t.number),
    // The team, in the same workspace as the cycle.
    foreignKey({
      name: 'cycle_team_fk',
      columns: [t.teamId, t.workspaceId],
      foreignColumns: [team.id, team.workspaceId],
    }).onDelete('restrict'),
    index('cycle_team_id_starts_on_idx').on(t.teamId, t.startsOn),
    check('cycle_name_check', isName(t.name)),
    check('cycle_dates_check', sql`${t.endsOn} >= ${t.startsOn}`),
    check('cycle_description_check', isAtMost(t.description, MARKDOWN_MAX_LENGTH)),
  ],
);

export const project = pgTable(
  'project',
  {
    id: id(),
    /** Copied from the team, for prefix uniqueness and the change log. */
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    /** Never changes (D12). In the team's workspace: `project_team_fk`. */
    teamId: uuid().notNull(),
    name: text().notNull(),
    /** Never changes (D15). */
    prefix: text().notNull(),
    access: text().$type<ProjectAccess>().notNull(),
    archivedAt: timestamp({ withTimezone: true }),
    /** The overview. Markdown. */
    description: text().notNull().default(''),
    /** A name of `projectIconSchema`. */
    icon: text(),
    color: text().$type<LabelColor>(),
    status: text().$type<ProjectStatus>().notNull().default('backlog'),
    priority: text().$type<IssuePriority>().notNull().default('none'),
    /** Must be able to see the project: a service rule, as for an assignee. */
    leadId: uuid().references(() => user.id, { onDelete: 'restrict' }),
    /** `YYYY-MM-DD`, without a time zone. */
    startDate: date({ mode: 'string' }),
    targetDate: date({ mode: 'string' }),
    /** The issue counter. Read and incremented under `SELECT … FOR UPDATE`. */
    nextIssueNumber: integer().notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  // Annotated: `team` and `project` reference each other's columns, which TypeScript can't infer.
  (t): PgTableExtraConfigValue[] => [
    unique('project_workspace_id_prefix_unique').on(t.workspaceId, t.prefix),
    // The team, in the same workspace as the project.
    foreignKey({
      name: 'project_team_fk',
      columns: [t.teamId, t.workspaceId],
      foreignColumns: [team.id, team.workspaceId],
    }).onDelete('restrict'),
    // The target of composite foreign keys that need the project to be in a given team.
    unique('project_id_team_id_unique').on(t.id, t.teamId),
    index('project_team_id_idx').on(t.teamId),
    check('project_name_check', isName(t.name)),
    check('project_prefix_check', matches(t.prefix, PROJECT_PREFIX_PATTERN)),
    check('project_access_check', isOneOf(t.access, projectAccessSchema.options)),
    check('project_description_check', isAtMost(t.description, MARKDOWN_MAX_LENGTH)),
    check('project_icon_check', isOneOf(t.icon, projectIconSchema.options)),
    check('project_color_check', isOneOf(t.color, labelColorSchema.options)),
    check('project_status_check', isOneOf(t.status, projectStatusSchema.options)),
    check('project_priority_check', isOneOf(t.priority, issuePrioritySchema.options)),
    check('project_dates_check', sql`${t.targetDate} >= ${t.startDate}`),
  ],
);

/** A step of a project. Progress is that of its issues, which nothing stores. */
export const milestone = pgTable(
  'milestone',
  {
    id: id(),
    /** Copied from the project, for the change log. */
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    projectId: uuid()
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    /** Markdown. */
    description: text().notNull().default(''),
    targetDate: date({ mode: 'string' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('milestone_workspace_id_idx').on(t.workspaceId),
    // The target of the issue's foreign key: a milestone of another project can't be set.
    unique('milestone_id_project_id_unique').on(t.id, t.projectId),
    index('milestone_project_id_idx').on(t.projectId),
    check('milestone_name_check', isName(t.name)),
    check('milestone_description_check', isAtMost(t.description, MARKDOWN_MAX_LENGTH)),
  ],
);

/** A status report on a project. The newest one gives the project's health. */
export const projectUpdate = pgTable(
  'project_update',
  {
    id: id(),
    /** Copied from the project, for the change log. */
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    projectId: uuid()
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    authorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    health: text().$type<ProjectHealth>().notNull(),
    /** Markdown. */
    body: text().notNull(),
    editedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('project_update_workspace_id_idx').on(t.workspaceId),
    index('project_update_project_id_idx').on(t.projectId),
    check('project_update_health_check', isOneOf(t.health, projectHealthSchema.options)),
    check('project_update_body_check', sql`char_length(${t.body}) between 1 and ${number(MARKDOWN_MAX_LENGTH)}`),
  ],
);

/** A goal of the workspace that groups projects (#709). The whole workspace sees it. */
export const initiative = pgTable(
  'initiative',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    /** Markdown. */
    description: text().notNull().default(''),
    icon: text().$type<ProjectIcon>(),
    color: text().$type<LabelColor>(),
    status: text().$type<InitiativeStatus>().notNull().default('planned'),
    ownerId: uuid().references(() => user.id, { onDelete: 'restrict' }),
    creatorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    targetDate: date({ mode: 'string' }),
    /** The initiative this one is part of (#810), of the same workspace; at most `INITIATIVE_DEPTH_MAX` levels. */
    parentId: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // The target of the foreign keys of its projects, updates and sub-initiatives: all are of its workspace.
    unique('initiative_id_workspace_id_unique').on(t.id, t.workspaceId),
    index('initiative_workspace_id_idx').on(t.workspaceId),
    // `no action`, checked at the end of a statement, so one statement can delete a whole tree.
    foreignKey({
      name: 'initiative_parent_fk',
      columns: [t.parentId, t.workspaceId],
      foreignColumns: [t.id, t.workspaceId],
    }),
    index('initiative_parent_id_idx').on(t.parentId).where(sql`${t.parentId} is not null`),
    check('initiative_parent_check', sql`${t.parentId} <> ${t.id}`),
    check('initiative_name_check', isName(t.name)),
    check('initiative_description_check', isAtMost(t.description, MARKDOWN_MAX_LENGTH)),
    check('initiative_icon_check', isOneOf(t.icon, projectIconSchema.options)),
    check('initiative_color_check', isOneOf(t.color, labelColorSchema.options)),
    check('initiative_status_check', isOneOf(t.status, initiativeStatusSchema.options)),
  ],
);

/**
 * A project of an initiative. Its sync scope is the **project's**, so only the people who see the project learn that
 * it belongs: a count, progress, health or date of an initiative is never more than what the person can see.
 */
export const initiativeProject = pgTable(
  'initiative_project',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    initiativeId: uuid().notNull(),
    projectId: uuid()
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('initiative_project_workspace_id_idx').on(t.workspaceId),
    // `restrict`, not `cascade`: every row that goes has to be in the change log, so the writer deletes them itself.
    foreignKey({
      name: 'initiative_project_initiative_fk',
      columns: [t.initiativeId, t.workspaceId],
      foreignColumns: [initiative.id, initiative.workspaceId],
    }).onDelete('restrict'),
    unique('initiative_project_initiative_id_project_id_unique').on(t.initiativeId, t.projectId),
    index('initiative_project_project_id_idx').on(t.projectId),
  ],
);

/** A status report on an initiative. The newest one gives the initiative's health. */
export const initiativeUpdate = pgTable(
  'initiative_update',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    initiativeId: uuid().notNull(),
    authorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    health: text().$type<ProjectHealth>().notNull(),
    /** Markdown. */
    body: text().notNull(),
    editedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('initiative_update_workspace_id_idx').on(t.workspaceId),
    foreignKey({
      name: 'initiative_update_initiative_fk',
      columns: [t.initiativeId, t.workspaceId],
      foreignColumns: [initiative.id, initiative.workspaceId],
    }).onDelete('restrict'),
    index('initiative_update_initiative_id_idx').on(t.initiativeId),
    check('initiative_update_health_check', isOneOf(t.health, projectHealthSchema.options)),
    check('initiative_update_body_check', sql`char_length(${t.body}) between 1 and ${number(MARKDOWN_MAX_LENGTH)}`),
  ],
);

/** A comment on a project update (#775). Flat: no replies. */
export const projectUpdateComment = pgTable(
  'project_update_comment',
  {
    id: id(),
    /** Copied from the update, for the change log, as `project_id` is. */
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    projectId: uuid()
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    /** The handler that deletes an update deletes its comments first, so that each gets its `change` row. */
    projectUpdateId: uuid()
      .notNull()
      .references(() => projectUpdate.id, { onDelete: 'restrict' }),
    authorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    /** Markdown. */
    body: text().notNull(),
    editedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('project_update_comment_workspace_id_idx').on(t.workspaceId),
    index('project_update_comment_project_update_id_idx').on(t.projectUpdateId),
    index('project_update_comment_project_id_idx').on(t.projectId),
    check(
      'project_update_comment_body_check',
      sql`char_length(${t.body}) between 1 and ${number(MARKDOWN_MAX_LENGTH)}`,
    ),
  ],
);

/** One person's one emoji on a project update, or, with `comment_id`, on a comment of it (#775). */
export const projectUpdateReaction = pgTable(
  'project_update_reaction',
  {
    id: id(),
    /** Copied from the update, for the change log, as `project_id` is. */
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    projectId: uuid()
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    projectUpdateId: uuid()
      .notNull()
      .references(() => projectUpdate.id, { onDelete: 'restrict' }),
    /** The handler that deletes a comment deletes its reactions first. */
    commentId: uuid().references(() => projectUpdateComment.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    emoji: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('project_update_reaction_workspace_id_idx').on(t.workspaceId),
    index('project_update_reaction_project_update_id_idx').on(t.projectUpdateId),
    index('project_update_reaction_project_id_idx').on(t.projectId),
    uniqueIndex('project_update_reaction_comment_id_user_id_emoji_unique')
      .on(t.commentId, t.userId, t.emoji)
      .where(sql`${t.commentId} is not null`),
    uniqueIndex('project_update_reaction_update_user_id_emoji_unique')
      .on(t.projectUpdateId, t.userId, t.emoji)
      .where(sql`${t.commentId} is null`),
    check(
      'project_update_reaction_emoji_check',
      sql`char_length(${t.emoji}) between 1 and ${number(REACTION_EMOJI_MAX_LENGTH)}`,
    ),
  ],
);

/** Members of a private project. A public project has no rows (D20). */
export const projectMember = pgTable(
  'project_member',
  {
    id: id(),
    projectId: uuid()
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('project_member_project_id_user_id_unique').on(t.projectId, t.userId),
    index('project_member_user_id_idx').on(t.userId),
  ],
);

// The permission rule (data-model.md, "The permission rule"): two views, and nothing else in the codebase decides
// read access. Read them only through `src/permission`, never join the membership tables yourself.
// The SQL is the data model's, word for word. drizzle-kit writes it into the migration and its snapshot, so a change
// here gets a migration like any table, and CI's "Migrations match the schema" check still covers it.

/**
 * One row per project and person who can see it: owners see every project of their workspace; a public project is
 * seen by its team, and in a public team by everyone but guests; a private one by its project members who are also in
 * the team. Current members only. Archived projects stay visible.
 */
export const visibleProject = pgView('visible_project', {
  projectId: uuid().notNull(),
  userId: uuid().notNull(),
}).as(sql`
-- Owners see every project in their workspace.
SELECT p.id AS project_id, wm.user_id
FROM project p
JOIN workspace_member wm
  ON wm.workspace_id = p.workspace_id
 AND wm.removed_at IS NULL
 AND wm.role = 'owner'

UNION

-- Public: everyone in the team.
SELECT p.id, tm.user_id
FROM project p
JOIN team_member tm ON tm.team_id = p.team_id
JOIN workspace_member wm
  ON wm.workspace_id = p.workspace_id
 AND wm.user_id = tm.user_id
 AND wm.removed_at IS NULL
WHERE p.access = 'public'

UNION

-- Public project of a public team: everyone in the workspace but guests.
SELECT p.id, wm.user_id
FROM project p
JOIN team t ON t.id = p.team_id AND t.access = 'public'
JOIN workspace_member wm
  ON wm.workspace_id = p.workspace_id
 AND wm.removed_at IS NULL
 AND wm.role IN ('owner', 'admin', 'member')
WHERE p.access = 'public'

UNION

-- Private: its project members, who are also in the team.
SELECT p.id, pm.user_id
FROM project p
JOIN project_member pm ON pm.project_id = p.id
JOIN team_member tm ON tm.team_id = p.team_id AND tm.user_id = pm.user_id
JOIN workspace_member wm
  ON wm.workspace_id = p.workspace_id
 AND wm.user_id = pm.user_id
 AND wm.removed_at IS NULL
WHERE p.access = 'private'
`);

/**
 * One row per team and person who can see it: current owners of its workspace, its members, and for a public team
 * every current member who is not a guest.
 */
export const visibleTeam = pgView('visible_team', {
  teamId: uuid().notNull(),
  userId: uuid().notNull(),
}).as(sql`
SELECT t.id AS team_id, wm.user_id
FROM team t
JOIN workspace_member wm
  ON wm.workspace_id = t.workspace_id AND wm.removed_at IS NULL AND wm.role = 'owner'
UNION
SELECT t.id, tm.user_id
FROM team t
JOIN team_member tm ON tm.team_id = t.id
JOIN workspace_member wm
  ON wm.workspace_id = t.workspace_id AND wm.user_id = tm.user_id AND wm.removed_at IS NULL
UNION
SELECT t.id, wm.user_id
FROM team t
JOIN workspace_member wm
  ON wm.workspace_id = t.workspace_id AND wm.removed_at IS NULL AND wm.role IN ('owner', 'admin', 'member')
WHERE t.access = 'public'
`);

/** The database's own order of the priorities (highest first), so sorting by it doesn't depend on the words. */
const PRIORITY_ORDER = sql.raw(`array[${issuePrioritySchema.options.map((name) => `'${name}'`).join(',')}]::text[]`);

// Two keys the API's issue list sorts by. `issue` indexes these same expressions (#608), and an index serves a page
// only while both are the same SQL. drizzle-kit does not see a changed expression: rename its index with the change.
export const priorityRank = (priority: SQLWrapper): SQL => sql`array_position(${PRIORITY_ORDER}, ${priority})`;
/** `none` stands for a missing due date: before or after every date, so it comes last in either direction. */
export const dueDateKey = (dueDate: SQLWrapper, none: 'infinity' | '-infinity'): SQL =>
  sql`coalesce(${dueDate}, ${sql.raw(`'${none}'`)}::date)`;

/**
 * The issue ID (`WEB-42`) is the project's prefix and `number`, and is not stored. The writer takes `number` from
 * `project.nextIssueNumber` and inserts the matching `issueAlias` in the same transaction. A deleted issue keeps its row, with
 * `deletedAt`, until the purge job removes it; its number is never given out again.
 */
export const issue = pgTable(
  'issue',
  {
    id: id(),
    projectId: uuid()
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    number: integer().notNull(),
    title: text().notNull(),
    /** Markdown. */
    description: text().notNull().default(''),
    /** +1 on every description change (ADR 0002 conflicts). */
    descriptionVersion: integer().notNull().default(0),
    status: text().$type<IssueStatus>().notNull().default('backlog'),
    /**
     * The team's status inside the category `status` (#714). The `issue_status_assign` trigger fills it for a writer
     * that names only the category, and replaces one that doesn't fit the category or the team.
     */
    statusId: uuid().references(() => teamStatus.id, { onDelete: 'restrict' }),
    priority: text().$type<IssuePriority>().notNull().default('none'),
    /** Must be able to see the project (D9): a service rule. */
    assigneeId: uuid().references(() => user.id, { onDelete: 'restrict' }),
    creatorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    /** In the same project: `issue_parent_fk`. One level only: a service rule. */
    parentId: uuid(),
    /** `YYYY-MM-DD`, without a time zone. */
    dueDate: date({ mode: 'string' }),
    /** A value of the estimate scale of the team that owns the project, or of one it had before. */
    estimate: smallint(),
    /**
     * The issue's cycle, in the team that owns its project (P2). Set from #421 on; not on the wire until then.
     * Restrict: a cycle with issues is never deleted.
     */
    cycleId: uuid().references(() => cycle.id, { onDelete: 'restrict' }),
    /** One of the project's milestones: `issue_milestone_fk`. */
    milestoneId: uuid(),
    /**
     * The SLA of the issue (#708), all null without one, and when it leaves the snooze of the triage queue. The
     * `issue_triage_sla` trigger keeps them, from the team's rules: a writer names none of the SLA ones.
     */
    slaStartedAt: timestamp({ withTimezone: true }),
    slaBreachesAt: timestamp({ withTimezone: true }),
    slaCompletedAt: timestamp({ withTimezone: true }),
    snoozedUntil: timestamp({ withTimezone: true }),
    /**
     * For the notices of `notification.triage`, never sent to clients: who snoozed the issue, until they are told it is
     * back, and the SLA deadline the at-risk and the breach notice were made for. No foreign key on `snoozed_by`: a
     * notice goes only to someone who can see the issue.
     */
    snoozedBy: uuid(),
    slaRiskNoticedFor: timestamp({ withTimezone: true }),
    slaBreachNoticedFor: timestamp({ withTimezone: true }),
    /**
     * When the issue was last set to Done, `null` in any other status. The `issue_completed_at` trigger writes it, so
     * no writer of `status` can forget it.
     */
    completedAt: timestamp({ withTimezone: true }),
    /** Set while the issue is archived: it leaves the lists and boards, and stays readable. */
    archivedAt: timestamp({ withTimezone: true }),
    /**
     * Set while the issue is in the trash (`issue.delete`). It is then gone for every read but the trash's, and the
     * purge job removes it after `ISSUE_TRASH_DAYS`.
     */
    deletedAt: timestamp({ withTimezone: true }),
    deletedBy: uuid().references(() => user.id, { onDelete: 'restrict' }),
    /**
     * The parent the issue lost because that parent went to the trash: restoring either puts the link back. No foreign
     * key: the parent may be purged.
     */
    detachedParentId: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('issue_project_id_number_unique').on(t.projectId, t.number),
    index('issue_cycle_id_idx').on(t.cycleId).where(sql`${t.cycleId} is not null`),
    foreignKey({
      name: 'issue_milestone_fk',
      columns: [t.milestoneId, t.projectId],
      foreignColumns: [milestone.id, milestone.projectId],
    }).onDelete('restrict'),
    index('issue_milestone_id_idx').on(t.milestoneId).where(sql`${t.milestoneId} is not null`),
    // The trash, newest first, and what the purge takes.
    index('issue_deleted_at_id_idx').on(t.deletedAt, t.id).where(sql`${t.deletedAt} is not null`),
    index('issue_detached_parent_id_idx').on(t.detachedParentId).where(sql`${t.detachedParentId} is not null`),
    // The target of the parent foreign key.
    unique('issue_id_project_id_unique').on(t.id, t.projectId),
    foreignKey({
      name: 'issue_parent_fk',
      columns: [t.parentId, t.projectId],
      foreignColumns: [t.id, t.projectId],
    }).onDelete('restrict'),
    index('issue_project_id_status_idx').on(t.projectId, t.status),
    index('issue_status_id_idx').on(t.statusId).where(sql`${t.statusId} is not null`),
    // What the notices of the triage queue and the SLAs look for, every minute.
    index('issue_snoozed_until_idx').on(t.snoozedUntil).where(sql`${t.snoozedBy} is not null`),
    index('issue_sla_running_idx')
      .on(t.slaBreachesAt)
      .where(sql`${t.slaCompletedAt} is null and ${t.slaBreachNoticedFor} is distinct from ${t.slaBreachesAt}`),
    index('issue_assignee_id_idx').on(t.assigneeId).where(sql`${t.assigneeId} is not null`),
    index('issue_parent_id_idx').on(t.parentId).where(sql`${t.parentId} is not null`),
    // The page order of the API's issue list, one per sort key, read in either direction (#608). The due date has a
    // second key, for the descending order.
    index('issue_updated_at_id_idx').on(t.updatedAt, t.id),
    index('issue_created_at_id_idx').on(t.createdAt, t.id),
    index('issue_priority_rank_id_idx').on(priorityRank(t.priority), t.id),
    index('issue_due_date_id_idx').on(dueDateKey(t.dueDate, 'infinity'), t.id),
    index('issue_due_date_desc_id_idx').on(dueDateKey(t.dueDate, '-infinity'), t.id),
    check('issue_title_check', hasTrimmedLength(t.title, ISSUE_TITLE_MAX_LENGTH)),
    check('issue_description_check', isAtMost(t.description, MARKDOWN_MAX_LENGTH)),
    check('issue_status_check', isOneOf(t.status, issueStatusSchema.options)),
    check('issue_priority_check', isOneOf(t.priority, issuePrioritySchema.options)),
    check('issue_estimate_check', sql`${t.estimate} between 1 and ${number(ESTIMATE_MAX)}`),
  ],
);

/**
 * Every issue ID an issue has had, the current one too. Rows are never updated or deleted, so the unique
 * constraint is what keeps a number from being given to two issues of a project (D4).
 */
export const issueAlias = pgTable(
  'issue_alias',
  {
    id: id(),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'restrict' }),
    /** The project the ID belongs to, not necessarily the issue's current one. */
    projectId: uuid()
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    number: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // Also the lookup that resolves an issue ID.
    unique('issue_alias_project_id_number_unique').on(t.projectId, t.number),
    index('issue_alias_issue_id_idx').on(t.issueId),
  ],
);

/** Workspace-wide (D14). */
export const label = pgTable(
  'label',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    color: text().$type<LabelColor>().notNull(),
    description: text().notNull().default(''),
    /** The group the label is in (a label with `is_group`), or null. */
    parentId: uuid(),
    /** A group holds labels and is never on an issue. A group is in no group. */
    isGroup: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // An index, because a unique constraint can't hold an expression. It also finds a workspace's labels.
    uniqueIndex('label_workspace_id_lower_name_unique').on(t.workspaceId, sql`lower(${t.name})`),
    check('label_name_check', isName(t.name)),
    check('label_color_check', isOneOf(t.color, labelColorSchema.options)),
    check('label_description_check', isAtMost(t.description, LABEL_DESCRIPTION_MAX_LENGTH)),
    check('label_group_check', sql`not (${t.isGroup} and ${t.parentId} is not null)`),
    foreignKey({ name: 'label_parent_id_label_id_fk', columns: [t.parentId], foreignColumns: [t.id] }).onDelete(
      'set null',
    ),
    index('label_parent_id_idx').on(t.parentId).where(sql`${t.parentId} is not null`),
  ],
);

export const issueLabel = pgTable(
  'issue_label',
  {
    id: id(),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'cascade' }),
    labelId: uuid()
      .notNull()
      .references(() => label.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('issue_label_issue_id_label_id_unique').on(t.issueId, t.labelId),
    index('issue_label_label_id_idx').on(t.labelId),
  ],
);

/**
 * A relation between two issues (P15, docs/product/glossary.md "relation"): `issue_id` blocks, or is a duplicate of,
 * `related_issue_id`. `related` is stored once, in id order (`issue_id` < `related_issue_id`), so one row is both
 * sides. One row per pair and type. Rows are written and removed only by `issue_relation.add` and `.remove`; people
 * who can see both issues receive the row, nobody else.
 */
export const issueRelation = pgTable(
  'issue_relation',
  {
    id: id(),
    /** Copied from the issues' project, for the change log. */
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'restrict' }),
    relatedIssueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'restrict' }),
    type: text().$type<IssueRelationType>().notNull(),
    createdBy: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('issue_relation_workspace_id_idx').on(t.workspaceId),
    unique('issue_relation_issue_id_related_issue_id_type_unique').on(t.issueId, t.relatedIssueId, t.type),
    index('issue_relation_related_issue_id_idx').on(t.relatedIssueId),
    check('issue_relation_type_check', isOneOf(t.type, issueRelationTypeSchema.options)),
    check('issue_relation_distinct_check', sql`${t.issueId} <> ${t.relatedIssueId}`),
    // `related` has no direction: one row, in id order.
    check('issue_relation_related_order_check', sql`${t.type} <> 'related' or ${t.issueId} < ${t.relatedIssueId}`),
  ],
);

/** Only the author edits or deletes. Deleting removes the row. */
export const comment = pgTable(
  'comment',
  {
    id: id(),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'restrict' }),
    authorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    /** Markdown, not empty. */
    body: text().notNull(),
    editedAt: timestamp({ withTimezone: true }),
    createdAt: writtenAt(),
    /**
     * The first comment of the thread this one replies in (#695), of the same issue. No foreign key: the replies stay
     * when that comment is deleted.
     */
    parentId: uuid(),
    /** When the thread was resolved: only on its first comment. */
    resolvedAt: timestamp({ withTimezone: true }),
    resolvedBy: uuid().references(() => user.id, { onDelete: 'restrict' }),
    /**
     * The GitHub login that wrote a comment issue sync brought over, when that account is no member here: `author_id` is
     * then the owner the app answers to. Set by the sync alone.
     */
    externalAuthor: text(),
  },
  (t) => [
    index('comment_issue_id_created_at_idx').on(t.issueId, t.createdAt),
    check('comment_body_check', sql`${trimmed(t.body)} <> '' and ${isAtMost(t.body, MARKDOWN_MAX_LENGTH)}`),
    check('comment_resolved_check', sql`(${t.resolvedAt} is null) = (${t.resolvedBy} is null)`),
    check('comment_resolved_root_check', sql`${t.resolvedAt} is null or ${t.parentId} is null`),
  ],
);

/** One person's one emoji on a comment, or, without `commentId`, on the issue's description (#695). */
export const reaction = pgTable(
  'reaction',
  {
    id: id(),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'restrict' }),
    /** The handler that deletes a comment deletes its reactions first, so that each gets its `change` row. */
    commentId: uuid().references(() => comment.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    emoji: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('reaction_issue_id_idx').on(t.issueId),
    uniqueIndex('reaction_comment_id_user_id_emoji_unique')
      .on(t.commentId, t.userId, t.emoji)
      .where(sql`${t.commentId} is not null`),
    uniqueIndex('reaction_description_user_id_emoji_unique')
      .on(t.issueId, t.userId, t.emoji)
      .where(sql`${t.commentId} is null`),
    check('reaction_emoji_check', sql`char_length(${t.emoji}) between 1 and ${number(REACTION_EMOJI_MAX_LENGTH)}`),
  ],
);

// The searched texts, folded (`thrustq_fold`, migration 0031), so a search and a list with `q` don't fold the text of
// every issue on each request (#615). Only triggers on `issue` and `comment` write them, in the transaction of the
// write, and `migrate.ts` fills in the rows that were there before. Nothing else may write them.
//
// Each row has its `workspace_id` (set by a trigger on insert; an issue never leaves its workspace). The indexes hold
// each trigram hashed with it (`trigramKeys`): a word few texts of a workspace have is found without reading them all,
// and from the entries of that workspace only (migration 0035, #636).

/** The keys the search's indexes hold for a folded text of a workspace: a query writes it the same way to use them. */
export const trigramKeys = (workspaceId: SQLWrapper, text: SQLWrapper): SQL =>
  sql`"public"."thrustq_trigram_keys"(${workspaceId}, ${text})`;

/** One row per issue: its title, and the searched part (the first 50,000 characters) of its description. */
export const issueSearch = pgTable(
  'issue_search',
  {
    issueId: uuid()
      .primaryKey()
      .references(() => issue.id, { onDelete: 'cascade' }),
    workspaceId: uuid().notNull(),
    title: text().notNull(),
    description: text().notNull(),
  },
  (t) => [
    index('issue_search_title_idx').using('gin', trigramKeys(t.workspaceId, t.title)),
    index('issue_search_description_idx').using('gin', trigramKeys(t.workspaceId, t.description)),
  ],
);

/** One row per comment: its whole body. */
export const commentSearch = pgTable(
  'comment_search',
  {
    commentId: uuid()
      .primaryKey()
      .references(() => comment.id, { onDelete: 'cascade' }),
    /** The comment's issue: a comment never moves. */
    issueId: uuid().notNull(),
    workspaceId: uuid().notNull(),
    body: text().notNull(),
  },
  (t) => [
    index('comment_search_issue_id_idx').on(t.issueId),
    index('comment_search_body_idx').using('gin', trigramKeys(t.workspaceId, t.body)),
  ],
);

/** The issue's Activity: one row per change, never edited. */
export const activityEvent = pgTable(
  'activity_event',
  {
    id: id(),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'restrict' }),
    actorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    kind: text().$type<ActivityEventKind>().notNull(),
    /** Old and new values. Never a project ID, prefix or issue number of another project. */
    data: jsonb().$type<Record<string, unknown>>().notNull(),
    /** For the comment kinds. No foreign key, so it survives the comment's deletion. */
    commentId: uuid(),
    createdAt: writtenAt(),
  },
  (t) => [
    index('activity_event_issue_id_created_at_idx').on(t.issueId, t.createdAt),
    // The issues that were ever in a cycle (`GET /api/cycles/{cycleId}/progress`): without these, every entry is read.
    index('activity_event_cycle_to_idx')
      .on(sql`(${t.data}->>'to')`)
      .where(sql`${t.kind} in ('cycle_changed', 'cycle_rollover')`),
    index('activity_event_cycle_from_idx')
      .on(sql`(${t.data}->>'from')`)
      .where(sql`${t.kind} in ('cycle_changed', 'cycle_rollover')`),
    // A deleted comment is found by its entry (`comment.edit`, `comment.delete`, `comment.create`'s id check).
    index('activity_event_comment_id_idx').on(t.commentId).where(sql`${t.commentId} is not null`),
    check('activity_event_kind_check', isOneOf(t.kind, activityEventKindSchema.options)),
  ],
);

/**
 * The projects named by a `moved` entry, and the other issue of a relation entry (`side` `other`: its project and
 * number), apart from the entry so each viewer gets only the ones they can see.
 */
export const activityEventRef = pgTable(
  'activity_event_ref',
  {
    id: id(),
    activityEventId: uuid()
      .notNull()
      .references(() => activityEvent.id, { onDelete: 'restrict' }),
    side: text().$type<ActivityEventRefSide>().notNull(),
    projectId: uuid()
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    /** The issue's number in that project. */
    number: integer().notNull(),
  },
  (t) => [
    unique('activity_event_ref_activity_event_id_side_unique').on(t.activityEventId, t.side),
    index('activity_event_ref_project_id_idx').on(t.projectId),
    check('activity_event_ref_side_check', isOneOf(t.side, activityEventRefSideSchema.options)),
  ],
);

/** The "new" marker (D7, D24): at most one row per issue, for its current assignee. Deleted on unassign. */
export const assignmentMarker = pgTable(
  'assignment_marker',
  {
    id: id(),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'restrict' }),
    /** Always the issue's assignee: a service rule. */
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    assignedAt: timestamp({ withTimezone: true }).notNull(),
    /** Null means the marker shows. */
    assignmentSeenAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique('assignment_marker_issue_id_unique').on(t.issueId),
    index('assignment_marker_user_id_unseen_idx').on(t.userId).where(sql`${t.assignmentSeenAt} is null`),
  ],
);

/**
 * A saved view (F19, Should). Personal: visible only to its owner, the user scope of the sync. Shared with a team
 * (P5, #444): `shared_with_team_id` is set, the row is in the team scope and every person who sees the team (and, for a
 * view of a project, the project) receives it, while only its creator, `user_id`, changes it. `project_id` and
 * `team_id` have foreign keys, but the IDs inside `filters` have none: a view whose project or label the person can't
 * see any more simply matches nothing. `project` and `team` rows are never deleted, so the keys never block.
 */
export const savedView = pgTable(
  'saved_view',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    scope: text().$type<SavedViewScope>().notNull(),
    /** Set only when `scope` is `project`. */
    projectId: uuid().references(() => project.id, { onDelete: 'restrict' }),
    /** Set only when `scope` is `team`. */
    teamId: uuid().references(() => team.id, { onDelete: 'restrict' }),
    /**
     * The team the view is shared with, null while it is personal. Only the view's own team, or the team of its
     * project, which `saved_view.set_sharing` checks (the database can't see through `project_id`).
     */
    sharedWithTeamId: uuid().references(() => team.id, { onDelete: 'restrict' }),
    /** Validated by the shared `savedViewFiltersSchema` before it is written. */
    filters: jsonb().$type<SavedViewFilters>().notNull(),
    layout: text().$type<SavedViewLayout>().notNull(),
    /** Grouping, ordering and properties (#694), validated by the shared `displayOptionsSchema`; null is the default. */
    display: jsonb().$type<DisplayOptions>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('saved_view_workspace_id_idx').on(t.workspaceId),
    index('saved_view_user_id_idx').on(t.userId),
    // The team scope's snapshot and purge read the views of a team.
    index('saved_view_shared_with_team_id_idx').on(t.sharedWithTeamId).where(sql`${t.sharedWithTeamId} is not null`),
    check('saved_view_name_check', isName(t.name)),
    check('saved_view_scope_check', isOneOf(t.scope, savedViewScopeSchema.options)),
    check('saved_view_layout_check', isOneOf(t.layout, savedViewLayoutSchema.options)),
    check('saved_view_filters_check', sql`jsonb_typeof(${t.filters}) = 'object'`),
    check('saved_view_display_check', sql`${t.display} is null or jsonb_typeof(${t.display}) = 'object'`),
    // Exactly one of `project_id`, `team_id`, or neither, as the scope says.
    check(
      'saved_view_scope_target_check',
      sql`(${t.scope} = 'project' and ${t.projectId} is not null and ${t.teamId} is null)
        or (${t.scope} = 'team' and ${t.teamId} is not null and ${t.projectId} is null)
        or (${t.scope} = 'my_issues' and ${t.projectId} is null and ${t.teamId} is null)`,
    ),
    // My issues is the person's own list: it can't be shared. A team view is shared with its own team only.
    check(
      'saved_view_shared_with_team_check',
      sql`${t.sharedWithTeamId} is null
        or (${t.scope} = 'project')
        or (${t.scope} = 'team' and ${t.sharedWithTeamId} = ${t.teamId})`,
    ),
  ],
);

/**
 * A dashboard of Insights (#777, data-model.md "dashboard"). Personal (the user scope) until its creator, `user_id`,
 * shares it with a team (`shared_with_team_id`, the team scope), and only the creator changes it, as a saved view.
 * `charts` are the queries of chart addresses: names and IDs, checked by the shared `dashboardChartsSchema`.
 */
export const dashboard = pgTable(
  'dashboard',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    sharedWithTeamId: uuid().references(() => team.id, { onDelete: 'restrict' }),
    charts: jsonb().$type<string[]>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('dashboard_user_id_idx').on(t.userId),
    index('dashboard_workspace_id_idx').on(t.workspaceId),
    // The team scope's snapshot and purge read the dashboards of a team.
    index('dashboard_shared_with_team_id_idx').on(t.sharedWithTeamId).where(sql`${t.sharedWithTeamId} is not null`),
    check('dashboard_name_check', isName(t.name)),
    check('dashboard_charts_check', sql`jsonb_typeof(${t.charts}) = 'array'`),
  ],
);

// Notifications (P7 to P11, data-model.md "notification"). All three tables are in the user scope: only their owner
// receives a row. Nothing here writes a notification yet (#434): the tables, the subscription and preference
// mutations and the sync rows are the foundation.

/**
 * One line of a person's Inbox. Written by the server only. `comment_id` has no foreign key, so a notification
 * survives the deletion of its comment (as `activity_event.comment_id` does). `emailed_at` is the email digest's own
 * record (P11) and never leaves the server. A row is deleted by the cleanup 90 days after it was made (P10).
 */
export const notification = pgTable(
  'notification',
  {
    id: id(),
    /** Copied from the issue's project, for the change log. */
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'restrict' }),
    type: text().$type<NotificationType>().notNull(),
    /** Who did it. */
    actorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    /** For `mentioned` and `commented`. No foreign key. */
    commentId: uuid(),
    /** Small, per type: `{ from, to }` for `status_changed`. */
    data: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** Null while unread. */
    readAt: timestamp({ withTimezone: true }),
    /** Hidden from the Inbox until then (#704). */
    snoozedUntil: timestamp({ withTimezone: true }),
    /** Set while its owner has it in the archive, out of the Inbox. An archived one is read. */
    archivedAt: timestamp({ withTimezone: true }),
    /** When the email digest took it in. Server only. */
    emailedAt: timestamp({ withTimezone: true }),
    /** When the web push job took it in (#704). Server only. */
    pushedAt: timestamp({ withTimezone: true }),
    createdAt: writtenAt(),
  },
  (t) => [
    // The Inbox's page order before #608. Kept for now: dropping it in that migration would deadlock with open writes.
    index('notification_user_id_created_at_idx').on(t.userId, t.createdAt),
    // The Inbox's page order, read backwards: unread first, each group newest first (#608).
    index('notification_inbox_idx').on(t.userId, t.workspaceId, sql`(${t.readAt} is null)`, t.createdAt, t.id),
    index('notification_issue_id_idx').on(t.issueId),
    index('notification_created_at_idx').on(t.createdAt),
    // The digest's pause: has this person been emailed in the last 15 minutes (#500, docs/guides/performance.md).
    index('notification_user_id_emailed_at_idx').on(t.userId, t.emailedAt).where(sql`${t.emailedAt} is not null`),
    // The types of an issue's notifications; the rest are a `page_notification`'s.
    check('notification_type_check', isOneOf(t.type, ISSUE_NOTIFICATION_TYPES)),
    check('notification_data_check', sql`jsonb_typeof(${t.data}) = 'object'`),
  ],
);

/**
 * One line of the Inbox about an initiative or a document (#810): a `notification` whose subject is not an issue, in a
 * table and a sync entity of its own, so the rows of issues keep their shape. The client reads both as notifications.
 * `comment_id` is a document comment or an initiative update, without a foreign key.
 */
export const pageNotification = pgTable(
  'page_notification',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    initiativeId: uuid().references(() => initiative.id, { onDelete: 'restrict' }),
    documentId: uuid().references((): AnyPgColumn => document.id, { onDelete: 'restrict' }),
    type: text().$type<NotificationType>().notNull(),
    actorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    commentId: uuid(),
    data: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    readAt: timestamp({ withTimezone: true }),
    snoozedUntil: timestamp({ withTimezone: true }),
    archivedAt: timestamp({ withTimezone: true }),
    emailedAt: timestamp({ withTimezone: true }),
    pushedAt: timestamp({ withTimezone: true }),
    createdAt: writtenAt(),
  },
  (t) => [
    index('page_notification_user_id_workspace_id_created_at_idx').on(t.userId, t.workspaceId, t.createdAt),
    index('page_notification_initiative_id_idx').on(t.initiativeId).where(sql`${t.initiativeId} is not null`),
    index('page_notification_document_id_idx').on(t.documentId).where(sql`${t.documentId} is not null`),
    // The digest, push and cleanup read by age.
    index('page_notification_created_at_idx').on(t.createdAt),
    index('page_notification_user_id_emailed_at_idx').on(t.userId, t.emailedAt).where(sql`${t.emailedAt} is not null`),
    check('page_notification_subject_check', sql`num_nonnulls(${t.initiativeId}, ${t.documentId}) = 1`),
    check('page_notification_type_check', isOneOf(t.type, PAGE_NOTIFICATION_TYPES)),
    check('page_notification_data_check', sql`jsonb_typeof(${t.data}) = 'object'`),
  ],
);

/**
 * A manual subscribe or unsubscribe of one person to one initiative or document (#810), as `issue_subscription` is for
 * an issue: no row means the automatic rules decide.
 */
export const pageSubscription = pgTable(
  'page_subscription',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    initiativeId: uuid().references(() => initiative.id, { onDelete: 'restrict' }),
    documentId: uuid().references((): AnyPgColumn => document.id, { onDelete: 'restrict' }),
    subscribed: boolean().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('page_subscription_user_id_initiative_id_unique').on(t.userId, t.initiativeId),
    unique('page_subscription_user_id_document_id_unique').on(t.userId, t.documentId),
    index('page_subscription_initiative_id_idx').on(t.initiativeId).where(sql`${t.initiativeId} is not null`),
    index('page_subscription_document_id_idx').on(t.documentId).where(sql`${t.documentId} is not null`),
    check('page_subscription_subject_check', sql`num_nonnulls(${t.initiativeId}, ${t.documentId}) = 1`),
  ],
);

/**
 * A preset of a document (#810), of the workspace (`team_id` null) or of a team, with the permission rules of issue
 * templates.
 */
export const documentTemplate = pgTable(
  'document_template',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    teamId: uuid().references(() => team.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    title: text().notNull(),
    /** Markdown. */
    content: text().notNull().default(''),
    /** A name of `projectIconSchema`; null draws the default. */
    icon: text(),
    color: text().$type<LabelColor>(),
    createdBy: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('document_template_workspace_id_idx').on(t.workspaceId),
    index('document_template_team_id_idx').on(t.teamId).where(sql`${t.teamId} is not null`),
    check('document_template_name_check', isName(t.name)),
    check('document_template_title_check', isAtMost(t.title, ISSUE_TITLE_MAX_LENGTH)),
    check('document_template_content_check', isAtMost(t.content, MARKDOWN_MAX_LENGTH)),
    check('document_template_icon_check', isOneOf(t.icon, projectIconSchema.options)),
    check('document_template_color_check', isOneOf(t.color, labelColorSchema.options)),
  ],
);

/**
 * A person's reminder on an issue (#704): `jobs/reminders.ts` turns a due one into a `reminder` notification and
 * deletes the row. At most one per person and issue. In the user scope.
 */
export const issueReminder = pgTable(
  'issue_reminder',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'restrict' }),
    remindAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('issue_reminder_user_id_issue_id_unique').on(t.userId, t.issueId),
    index('issue_reminder_issue_id_idx').on(t.issueId),
    // What the job reads every minute.
    index('issue_reminder_remind_at_idx').on(t.remindAt),
  ],
);

/**
 * That a person was told about a due date (#704), so they are told once per issue, date and kind, whatever they do with
 * the notification afterwards. Server only; the cleanup removes it after the notifications' own 90 days.
 */
export const dueNotice = pgTable(
  'due_notice',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'restrict' }),
    dueDate: date({ mode: 'string' }).notNull(),
    kind: text().$type<'soon' | 'overdue'>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('due_notice_issue_id_user_id_due_date_kind_unique').on(t.issueId, t.userId, t.dueDate, t.kind),
    index('due_notice_created_at_idx').on(t.createdAt),
    check('due_notice_kind_check', isOneOf(t.kind, ['soon', 'overdue'])),
  ],
);

/**
 * A manual subscribe (`true`) or unsubscribe (`false`) of one person to one issue (P7). A manual unsubscribe wins over
 * subscribing automatically, so the row is what the automatic rules (#434) look at first. No row: the automatic rules
 * decide. At most one row per person and issue.
 */
export const issueSubscription = pgTable(
  'issue_subscription',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'restrict' }),
    subscribed: boolean().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('issue_subscription_user_id_issue_id_unique').on(t.userId, t.issueId),
    // The subscribers of an issue (#434).
    index('issue_subscription_issue_id_idx').on(t.issueId),
  ],
);

/**
 * The in-app and the email switch of one person for one notification type in one workspace (P11). No row: the
 * defaults of the shared `defaultNotificationPreference`. The workspace is there because every change names one.
 */
export const notificationPreference = pgTable(
  'notification_preference',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    type: text().$type<NotificationType>().notNull(),
    inApp: boolean().notNull(),
    email: boolean().notNull(),
  },
  (t) => [
    unique('notification_preference_user_id_workspace_id_type_unique').on(t.userId, t.workspaceId, t.type),
    check('notification_preference_type_check', isOneOf(t.type, notificationTypeSchema.options)),
  ],
);

/**
 * Whether one person closed or opened the group of one issue status in their lists (#449, P6; group-collapse-state.md).
 * One setting for every list. No row for a status: the default of the shared `isGroupCollapsed`. The workspace is there
 * because every change names one, so someone in several has one setting in each.
 */
export const groupCollapse = pgTable(
  'group_collapse',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    status: text().$type<IssueStatus>().notNull(),
    collapsed: boolean().notNull(),
  },
  (t) => [
    unique('group_collapse_user_id_workspace_id_status_unique').on(t.userId, t.workspaceId, t.status),
    check('group_collapse_status_check', isOneOf(t.status, issueStatusSchema.options)),
  ],
);

/**
 * A favorite of a person (#699): an issue, project, saved view, cycle or document (#710), in their order. `target_id` has no foreign key:
 * it names a row of the table `kind` says. A favorite whose target is out of the person's sight stays, and the client
 * doesn't show it; deleting a saved view or a cycle, or purging a document, deletes its favorites.
 */
export const favorite = pgTable(
  'favorite',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    kind: text().$type<FavoriteKind>().notNull(),
    targetId: uuid().notNull(),
    position: integer().notNull(),
  },
  (t) => [
    unique('favorite_user_id_workspace_id_kind_target_id_unique').on(t.userId, t.workspaceId, t.kind, t.targetId),
    check('favorite_kind_check', isOneOf(t.kind, favoriteKindSchema.options)),
  ],
);

/**
 * Issue templates (#703): a preset of an issue and its sub-issues, of the workspace (`team_id` null) or of a team. A
 * team template with a project may repeat; `jobs/recurring-issues.ts` then makes its issues. The ids inside
 * `label_ids` and `sub_issues` have no foreign keys: whoever uses a template drops the ones that are gone.
 */
export const issueTemplate = pgTable(
  'issue_template',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    teamId: uuid().references(() => team.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    title: text().notNull(),
    description: text().notNull(),
    status: text().$type<IssueStatus>(),
    /** A status of the team inside `status` (#775). `team_status.delete` moves it with the team's issues. */
    statusId: uuid().references(() => teamStatus.id, { onDelete: 'set null' }),
    priority: text().$type<IssuePriority>(),
    assigneeId: uuid().references(() => user.id, { onDelete: 'restrict' }),
    labelIds: uuid().array().notNull(),
    projectId: uuid().references(() => project.id, { onDelete: 'restrict' }),
    dueInDays: integer(),
    /** Used where the scale of the issue's team has it, else left out. */
    estimate: smallint(),
    subIssues: jsonb().$type<TemplateSubIssue[]>().notNull(),
    repeatUnit: text().$type<RepeatUnit>(),
    repeatEvery: integer(),
    repeatFrom: date({ mode: 'string' }),
    repeatNext: date({ mode: 'string' }),
    repeatLast: date({ mode: 'string' }),
    repeatBy: uuid().references(() => user.id, { onDelete: 'restrict' }),
    createdBy: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('issue_template_workspace_id_idx').on(t.workspaceId),
    // What the job looks for: the schedules that are due.
    index('issue_template_repeat_next_idx').on(t.repeatNext).where(sql`${t.repeatNext} is not null`),
    check('issue_template_name_check', isName(t.name)),
    check('issue_template_title_check', isAtMost(t.title, ISSUE_TITLE_MAX_LENGTH)),
    check('issue_template_description_check', isAtMost(t.description, MARKDOWN_MAX_LENGTH)),
    check('issue_template_status_check', isOneOf(t.status, workflowStatusSchema.options)),
    check('issue_template_priority_check', isOneOf(t.priority, issuePrioritySchema.options)),
    check('issue_template_due_in_days_check', sql`${t.dueInDays} between 0 and ${number(TEMPLATE_DUE_IN_DAYS_MAX)}`),
    check('issue_template_estimate_check', sql`${t.estimate} between 1 and ${number(ESTIMATE_MAX)}`),
    check(
      'issue_template_sub_issues_check',
      sql`jsonb_typeof(${t.subIssues}) = 'array' and jsonb_array_length(${t.subIssues}) <= ${number(TEMPLATE_SUB_ISSUE_LIMIT)}`,
    ),
    check('issue_template_project_check', sql`${t.projectId} is null or ${t.teamId} is not null`),
    check('issue_template_repeat_unit_check', isOneOf(t.repeatUnit, repeatUnitSchema.options)),
    check(
      'issue_template_repeat_every_check',
      sql`${t.repeatEvery} between 1 and ${number(TEMPLATE_REPEAT_EVERY_MAX)}`,
    ),
    // A schedule is whole or absent, and needs a project to make issues in.
    check(
      'issue_template_repeat_check',
      sql`num_nonnulls(${t.repeatUnit}, ${t.repeatEvery}, ${t.repeatFrom}, ${t.repeatNext}, ${t.repeatBy}) in (0, 5)
        and (${t.repeatUnit} is null or ${t.projectId} is not null)`,
    ),
  ],
);

// Sync (ADR 0002, data-model.md "Sync"). Server-only: none of these syncs. Only `src/sync/change-writer.ts` writes
// `workspace_counter` and `change`; `src/sync/change-writer.spec.ts` fails when other code does.

/**
 * The change counter of a workspace, one row created with the workspace. Every transaction that writes a change locks
 * this row and holds it until commit, so `seq` becomes visible in order and without gaps.
 */
export const workspaceCounter = pgTable('workspace_counter', {
  workspaceId: uuid()
    .primaryKey()
    .references(() => workspace.id, { onDelete: 'restrict' }),
  /** The `seq` of the workspace's last change, 0 before the first. */
  lastSeq: bigint({ mode: 'number' }).notNull().default(0),
  /**
   * Changes with `seq` up to this one may have been deleted from the log: a pull from a cursor below it answers
   * `reset` with `cursor_expired` (sync-protocol.md, decision 28). Whatever deletes changes raises it in the same
   * transaction. 0 while the whole log is kept, as in the MVP.
   */
  expiredSeq: bigint({ mode: 'number' }).notNull().default(0),
});

/**
 * A Markdown page of the workspace (no team or project), a team or a project (#710; docs/product/documents.md), nested
 * under a document of the same place. Deleting is soft: a document in the trash is in no scope, and the purge removes
 * it after `DOCUMENT_TRASH_DAYS`.
 */
export const document = pgTable(
  'document',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    teamId: uuid().references(() => team.id, { onDelete: 'restrict' }),
    projectId: uuid().references(() => project.id, { onDelete: 'restrict' }),
    /** In the same place: a service rule, held by the advisory lock of the workspace's document tree. */
    parentId: uuid().references((): AnyPgColumn => document.id, { onDelete: 'set null' }),
    title: text().notNull(),
    /** Markdown. */
    content: text().notNull().default(''),
    /** +1 on every change of `content` (`document.set_content`). */
    contentVersion: integer().notNull().default(0),
    /** A name of `projectIconSchema`; null draws the default. */
    icon: text(),
    /** Null draws the default. */
    color: text().$type<LabelColor>(),
    reactions: jsonb().$type<DocumentReaction[]>().notNull().default([]),
    creatorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    updatedBy: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp({ withTimezone: true }),
    deletedBy: uuid().references(() => user.id, { onDelete: 'restrict' }),
    /**
     * The document whose deletion put this one in the trash, itself or one above it: restoring that one brings it back.
     * No foreign key: that one may be purged.
     */
    deletedRootId: uuid(),
  },
  (t) => [
    index('document_workspace_id_idx').on(t.workspaceId),
    index('document_team_id_idx').on(t.teamId).where(sql`${t.teamId} is not null`),
    index('document_project_id_idx').on(t.projectId).where(sql`${t.projectId} is not null`),
    index('document_parent_id_idx').on(t.parentId).where(sql`${t.parentId} is not null`),
    // The trash, and what the purge takes.
    index('document_deleted_at_idx').on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
    index('document_deleted_root_id_idx').on(t.deletedRootId).where(sql`${t.deletedRootId} is not null`),
    check('document_title_check', hasTrimmedLength(t.title, ISSUE_TITLE_MAX_LENGTH)),
    check('document_content_check', isAtMost(t.content, MARKDOWN_MAX_LENGTH)),
    check('document_place_check', sql`num_nonnulls(${t.teamId}, ${t.projectId}) <= 1`),
    check('document_icon_check', isOneOf(t.icon, projectIconSchema.options)),
    check('document_color_check', isOneOf(t.color, labelColorSchema.options)),
    check('document_reactions_check', sql`jsonb_typeof(${t.reactions}) = 'array'`),
  ],
);

/**
 * A comment on a document. Threads are one level deep, as on issues. Deleting leaves an empty tombstone, so a second
 * device's delete is a no-op and a later edit is told the comment was deleted.
 */
export const documentComment = pgTable(
  'document_comment',
  {
    id: id(),
    /** Copied from the document, for the change log. */
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    documentId: uuid()
      .notNull()
      .references(() => document.id, { onDelete: 'cascade' }),
    /** No foreign key: the replies stay when the first comment is deleted. */
    parentId: uuid(),
    authorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    /** Markdown, not empty, and empty only on a deleted one. */
    body: text().notNull(),
    reactions: jsonb().$type<DocumentReaction[]>().notNull().default([]),
    editedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    resolvedAt: timestamp({ withTimezone: true }),
    resolvedBy: uuid().references(() => user.id, { onDelete: 'restrict' }),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index('document_comment_document_id_idx').on(t.documentId),
    index('document_comment_workspace_id_idx').on(t.workspaceId),
    check(
      'document_comment_body_check',
      sql`(${t.deletedAt} is not null or ${trimmed(t.body)} <> '') and ${isAtMost(t.body, MARKDOWN_MAX_LENGTH)}`,
    ),
    check('document_comment_reactions_check', sql`jsonb_typeof(${t.reactions}) = 'array'`),
    check('document_comment_resolved_check', sql`(${t.resolvedAt} is null) = (${t.resolvedBy} is null)`),
    check('document_comment_resolved_root_check', sql`${t.resolvedAt} is null or ${t.parentId} is null`),
  ],
);

/** The history of a document: what its title and text were after a save. Not synced; read online. */
export const documentVersion = pgTable(
  'document_version',
  {
    id: id(),
    documentId: uuid()
      .notNull()
      .references(() => document.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    content: text().notNull(),
    authorId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    /** The device that saved it (`client_id` of the push): saves of one device fold into one version. */
    clientId: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('document_version_document_id_idx').on(t.documentId, t.createdAt, t.id)],
);

/**
 * The change log: one row per write to a synced row, in the writer's transaction. No row data: a pull reads the
 * current row. The scope columns are the pull's filters, and every one that is set must pass (`scopeVisibleTo`).
 */
export const change = pgTable(
  'change',
  {
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    /** From `workspace_counter`. Per workspace, from 1, no gaps. */
    seq: bigint({ mode: 'number' }).notNull(),
    /** The synced table: an `entity` name of the protocol. */
    entity: text().$type<SyncEntity>().notNull(),
    entityId: uuid().notNull(),
    op: text().$type<SyncChangeOp>().notNull(),
    projectId: uuid(),
    /** A second project the row names: `activity_event_ref`, and an `issue_alias` from before a move. */
    refProjectId: uuid(),
    teamId: uuid(),
    userId: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'change_pkey', columns: [t.workspaceId, t.seq] }),
    // The pull's look at one row's newest change before the cursor (sync-protocol.md, decision 55).
    index('change_row_idx').on(t.workspaceId, t.entity, t.entityId, t.seq),
    check('change_seq_check', sql`${t.seq} > 0`),
    check('change_entity_check', isOneOf(t.entity, syncEntities)),
    check('change_op_check', isOneOf(t.op, syncChangeOpSchema.options)),
  ],
);

const mutationOutcomes = [appliedResultSchema.shape.status.value, rejectedResultSchema.shape.status.value] as const;
export type MutationOutcome = (typeof mutationOutcomes)[number];

/** Idempotency for push: a retried mutation gets the stored result. Deleted by the cleanup job after 30 days. */
export const clientMutationResult = pgTable(
  'client_mutation_result',
  {
    /** The client installation, made once per local database. */
    clientId: uuid().notNull(),
    mutationId: uuid().notNull(),
    /** A retry from another person is refused. */
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** The mutation name, such as `issue.set_status`. */
    name: text().notNull(),
    outcome: text().$type<MutationOutcome>().notNull(),
    /** What the push answered: the result, or the rejection's code, message and details. */
    result: jsonb().$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'client_mutation_result_pkey', columns: [t.clientId, t.mutationId] }),
    // Whether a client has results of another person, asked on every push (sync/push.service.ts).
    index('client_mutation_result_client_id_user_id_idx').on(t.clientId, t.userId),
    // The cleanup job's lookup (jobs/cleanup.ts).
    index('client_mutation_result_created_at_idx').on(t.createdAt),
    check('client_mutation_result_outcome_check', isOneOf(t.outcome, mutationOutcomes)),
  ],
);

/** The zero UUID: stands in for a null scope in the one-open-invitation index, which treats nulls as equal. */
const NIL_UUID = sql`'00000000-0000-0000-0000-000000000000'::uuid`;

/**
 * An offer to join a workspace, team or project (D18), as a Member or, by email only, as an owner (#700). By email it works only for the invited
 * address; by link it is single-use. Only a hash of the token is stored (ADR 0003): a link invitation gets it at
 * creation, an email invitation when the worker makes the token and sends the email. Server-only: it doesn't sync.
 * Pending means not accepted, not revoked and not expired.
 */
export const invitation = pgTable(
  'invitation',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    /** Set for team and project invitations. In the workspace: `invitation_team_fk`. */
    teamId: uuid(),
    /** Set for project invitations, in that project's team: `invitation_project_fk`. */
    projectId: uuid(),
    kind: text().$type<InvitationKind>().notNull(),
    /** Trimmed and lowercased. Set when `kind` is `email`, null for a link. */
    email: text(),
    /** The role accepting gives a new member (#700). Only an email invitation can give `owner`. */
    role: text().$type<WorkspaceRole>().notNull().default('member'),
    /** SHA-256 of the token. Null until the worker makes the token of an email invitation. */
    tokenHash: bytea(),
    invitedById: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    /** `created_at` + 7 days; "resend" sets it to now + 7 days. */
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    acceptedAt: timestamp({ withTimezone: true }),
    acceptedById: uuid().references(() => user.id, { onDelete: 'restrict' }),
    revokedAt: timestamp({ withTimezone: true }),
    /** The people a link invitation is no longer for (`invitation-access.ts`). Empty for an email invitation. */
    excludedUserIds: uuid().array().notNull().default(sql`'{}'`),
    createdAt: createdAt(),
  },
  (t): PgTableExtraConfigValue[] => [
    unique('invitation_token_hash_unique').on(t.tokenHash),
    foreignKey({
      name: 'invitation_team_fk',
      columns: [t.teamId, t.workspaceId],
      foreignColumns: [team.id, team.workspaceId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'invitation_project_fk',
      columns: [t.projectId, t.teamId],
      foreignColumns: [project.id, project.teamId],
    }).onDelete('restrict'),
    // One open email invitation per address and scope. A null team or project counts as a value
    // (`NULLS NOT DISTINCT`, which Drizzle can't write on an index).
    uniqueIndex('invitation_open_email_unique')
      .on(t.workspaceId, t.email, sql`coalesce(${t.teamId}, ${NIL_UUID})`, sql`coalesce(${t.projectId}, ${NIL_UUID})`)
      .where(sql`${t.kind} = 'email' and ${t.acceptedAt} is null and ${t.revokedAt} is null`),
    // The pending lists.
    index('invitation_workspace_id_pending_idx')
      .on(t.workspaceId)
      .where(sql`${t.acceptedAt} is null and ${t.revokedAt} is null`),
    // The cleanup job's lookup (jobs/cleanup.ts).
    index('invitation_expires_at_idx').on(t.expiresAt),
    check('invitation_kind_check', isOneOf(t.kind, invitationKindSchema.options)),
    check('invitation_role_check', isOneOf(t.role, workspaceRoleSchema.options)),
    // A link is for whoever holds it, so it never gives more than membership.
    check('invitation_link_role_check', sql`${t.kind} <> 'link' or ${t.role} = 'member'`),
    check(
      'invitation_email_check',
      sql`(${t.kind} = 'email' and ${t.email} is not null) or (${t.kind} = 'link' and ${t.email} is null)`,
    ),
    // A link has no email to send, so it is made with its token.
    check('invitation_link_token_check', sql`${t.kind} <> 'link' or ${t.tokenHash} is not null`),
    check('invitation_project_team_check', sql`${t.projectId} is null or ${t.teamId} is not null`),
  ],
);

/**
 * One sign-in email (D16, ADR 0003): the link and the code share the row, its expiry and its single use. Only a hash
 * of the link token and an HMAC of the code are stored, never the values (`auth/sign-in-secrets.ts`). Server-only:
 * it doesn't sync.
 */
export const signInRequest = pgTable(
  'sign_in_request',
  {
    id: id(),
    /** Trimmed and lowercased, like `user.email`. */
    email: text().notNull(),
    /** SHA-256 of the link token. */
    tokenHash: bytea().notNull(),
    /** HMAC-SHA-256 of the 6-digit code, keyed by `SIGN_IN_CODE_SECRET`. */
    codeHmac: bytea().notNull(),
    /** A relative path to open after sign-in, checked by `redirectPathSchema` before it is written. */
    redirectPath: text(),
    /**
     * The link invitation whose token came with the request (D18). It lets an address that is not otherwise invited in
     * once, if the invitation is still pending when the sign-in is confirmed. Null when no valid token came.
     */
    invitationId: uuid().references(() => invitation.id, { onDelete: 'set null' }),
    /** Wrong codes. At `SIGN_IN_MAX_CODE_ATTEMPTS` the request is used up. */
    attempts: smallint().notNull().default(0),
    /** `created_at` + 15 minutes. */
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    /** Set by the one conditional update that uses the link or the code. */
    consumedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('sign_in_request_token_hash_unique').on(t.tokenHash),
    index('sign_in_request_email_idx').on(t.email),
    // The cleanup job's lookup (jobs/cleanup.ts).
    index('sign_in_request_expires_at_idx').on(t.expiresAt),
    check('sign_in_request_attempts_check', sql`${t.attempts} >= 0`),
  ],
);

/** The longest `session.user_agent` kept; a longer header is cut. */
export const SESSION_USER_AGENT_MAX_LENGTH = 512;

/**
 * A signed-in browser (ADR 0003, Sessions): a random opaque token in a cookie, of which only the SHA-256 is stored.
 * Valid while `revoked_at` is null and `expires_at` is in the future; `expires_at` is pushed forward while in use.
 * Server-only: it doesn't sync.
 */
export const session = pgTable(
  'session',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** SHA-256 of the cookie token. */
    tokenHash: bytea().notNull(),
    /** 30 days after the last extension. */
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastUsedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp({ withTimezone: true }),
    /** For a later "your sessions" list. Cut to `SESSION_USER_AGENT_MAX_LENGTH`. */
    userAgent: text(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('session_token_hash_unique').on(t.tokenHash),
    index('session_user_id_idx').on(t.userId),
    // The cleanup job's lookup (jobs/cleanup.ts).
    index('session_expires_at_idx').on(t.expiresAt),
    check('session_user_agent_check', isAtMost(t.userAgent, SESSION_USER_AGENT_MAX_LENGTH)),
  ],
);

/**
 * A browser that asked for web push (#704): where its push service takes messages for it and what they are encrypted
 * with. It belongs to the session it was made in, so signing out ends it. Server only: it doesn't sync, and it is a
 * person's and a browser's, not a workspace's.
 */
export const pushSubscription = pgTable(
  'push_subscription',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    sessionId: uuid()
      .notNull()
      .references(() => session.id, { onDelete: 'cascade' }),
    /** The address of the push service, as the browser gave it: a capability, never logged or sent back. */
    endpoint: text().notNull(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('push_subscription_endpoint_unique').on(t.endpoint),
    index('push_subscription_user_id_idx').on(t.userId),
    index('push_subscription_session_id_idx').on(t.sessionId),
    check('push_subscription_endpoint_check', isAtMost(t.endpoint, PUSH_ENDPOINT_MAX_LENGTH)),
  ],
);

/**
 * A device of the mobile app to push to: the token Apple or Google gave it. It belongs to the API token it was
 * registered with and is pushed to only while that one works, about that one's workspace. Server-only: it doesn't sync.
 */
export const pushDevice = pgTable(
  'push_device',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    apiTokenId: uuid()
      .notNull()
      .references(() => apiToken.id, { onDelete: 'cascade' }),
    platform: text().$type<PushDevicePlatform>().notNull(),
    /** A capability, never logged or sent back. */
    token: text().notNull(),
    /** Which APNs gateway the token is for. Null for Android. */
    apnsEnvironment: text().$type<ApnsEnvironment>(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('push_device_token_unique').on(t.token),
    index('push_device_user_id_idx').on(t.userId),
    index('push_device_api_token_id_idx').on(t.apiTokenId),
    check('push_device_token_check', isAtMost(t.token, PUSH_DEVICE_TOKEN_MAX_LENGTH)),
    check('push_device_platform_check', isOneOf(t.platform, pushDevicePlatformSchema.options)),
    check('push_device_apns_environment_check', isOneOf(t.apnsEnvironment, apnsEnvironmentSchema.options)),
    check('push_device_environment_platform_check', sql`(${t.platform} = 'ios') = (${t.apnsEnvironment} is not null)`),
  ],
);

/**
 * Fixed-window counters of the rate limits (ADR 0003), written only by `RateLimiter`. A row counts the requests of one
 * key in one window. Rows of past windows are never read again; `RateLimiter` deletes them after a day.
 */
export const rateLimitCounter = pgTable(
  'rate_limit_counter',
  {
    /** The limit's name and what it counts, e.g. `sign_in:email:<sha256 of the email>` or `sign_in:ip:<address>`. */
    key: text().notNull(),
    /** Start of the window: the database clock rounded down to the window length. */
    windowStart: timestamp({ withTimezone: true }).notNull(),
    count: integer().notNull(),
  },
  (t) => [primaryKey({ name: 'rate_limit_counter_pkey', columns: [t.key, t.windowStart] })],
);

export type User = typeof user.$inferSelect;
export type NewUser = typeof user.$inferInsert;
/** Where a file's bytes are (#701). */
export const ATTACHMENT_STORAGES = ['database', 's3'] as const;
export type AttachmentStorageKind = (typeof ATTACHMENT_STORAGES)[number];

/**
 * A file attached to an issue or one of its comments (#701). Who may read it is who may see the issue; the text that
 * links to it decides nothing. A file uploaded for an issue that isn't made yet has no issue, and only its uploader
 * sees it, until `issue.create` claims it. The bytes are in the storage it names, under its id. Not synced.
 *
 * Deleting a row releases the bytes: a trigger (hand-written in the migration) deletes them from `attachment_blob`, or
 * notes them in `attachment_trash` for the cleanup to remove from the bucket. A duplicate of an issue gets rows of its
 * own that name the same bytes (`blob_id`, #776); they go with the last row that names them.
 */
export const attachment = pgTable(
  'attachment',
  {
    id: uuid().primaryKey(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    issueId: uuid().references(() => issue.id, { onDelete: 'cascade' }),
    /** A file of a document (#710) instead of an issue: whoever may see the document may read it. */
    documentId: uuid().references(() => document.id, { onDelete: 'cascade' }),
    uploaderId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    /** Told by the file's first bytes. */
    contentType: text().$type<AttachmentContentType>().notNull(),
    size: integer().notNull(),
    storage: text().$type<AttachmentStorageKind>().notNull(),
    /** The id the bytes are stored under, when it is another row's (a copy); `null` for the file's own. */
    blobId: uuid(),
    /** When the cleanup first saw a text link to the file (#776); `null` for one no text ever linked. */
    linkedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('attachment_workspace_id_idx').on(t.workspaceId),
    index('attachment_blob_id_idx').on(t.blobId).where(sql`${t.blobId} is not null`),
    index('attachment_unlinked_idx').on(t.createdAt).where(sql`${t.linkedAt} is null`),
    index('attachment_issue_id_idx').on(t.issueId),
    index('attachment_document_id_idx').on(t.documentId).where(sql`${t.documentId} is not null`),
    index('attachment_unclaimed_idx').on(t.createdAt).where(sql`${t.issueId} is null and ${t.documentId} is null`),
    check('attachment_target_check', sql`num_nonnulls(${t.issueId}, ${t.documentId}) <= 1`),
    check('attachment_name_check', sql`char_length(${t.name}) between 1 and ${number(ATTACHMENT_NAME_MAX_LENGTH)}`),
    check('attachment_content_type_check', isOneOf(t.contentType, ATTACHMENT_CONTENT_TYPES)),
    check('attachment_size_check', sql`${t.size} between 1 and ${number(ATTACHMENT_MAX_BYTES)}`),
    check('attachment_storage_check', isOneOf(t.storage, ATTACHMENT_STORAGES)),
  ],
);

/** The bytes of a file kept in the database, under the attachment's id. No foreign key: they are written first. */
export const attachmentBlob = pgTable(
  'attachment_blob',
  {
    id: uuid().primaryKey(),
    data: bytea().notNull(),
  },
  (t) => [check('attachment_blob_size_check', sql`octet_length(${t.data}) <= ${number(ATTACHMENT_MAX_BYTES)}`)],
);

/**
 * Bytes the cleanup removes: those of a deleted file in a bucket, and those of an upload that never finished (noted
 * before they are stored, and taken out in the transaction that records the file).
 */
export const attachmentTrash = pgTable(
  'attachment_trash',
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    storage: text().$type<AttachmentStorageKind>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [check('attachment_trash_storage_check', isOneOf(t.storage, ATTACHMENT_STORAGES))],
);

export type Workspace = typeof workspace.$inferSelect;
export type NewWorkspace = typeof workspace.$inferInsert;
export type WorkspaceMember = typeof workspaceMember.$inferSelect;
export type NewWorkspaceMember = typeof workspaceMember.$inferInsert;
export type Team = typeof team.$inferSelect;
export type NewTeam = typeof team.$inferInsert;
export type TeamMember = typeof teamMember.$inferSelect;
export type Cycle = typeof cycle.$inferSelect;
export type NewCycle = typeof cycle.$inferInsert;
export type NewTeamMember = typeof teamMember.$inferInsert;
export type Project = typeof project.$inferSelect;
export type Milestone = typeof milestone.$inferSelect;
export type ProjectUpdateRow = typeof projectUpdate.$inferSelect;
export type ProjectUpdateCommentRow = typeof projectUpdateComment.$inferSelect;
export type ProjectUpdateReactionRow = typeof projectUpdateReaction.$inferSelect;
export type Initiative = typeof initiative.$inferSelect;
export type InitiativeProject = typeof initiativeProject.$inferSelect;
export type InitiativeUpdateRow = typeof initiativeUpdate.$inferSelect;
export type NewMilestone = typeof milestone.$inferInsert;
export type NewProjectUpdate = typeof projectUpdate.$inferInsert;
export type NewProjectUpdateComment = typeof projectUpdateComment.$inferInsert;
export type NewProjectUpdateReaction = typeof projectUpdateReaction.$inferInsert;
export type NewProject = typeof project.$inferInsert;
export type ProjectMember = typeof projectMember.$inferSelect;
export type NewProjectMember = typeof projectMember.$inferInsert;
export type Issue = typeof issue.$inferSelect;
export type NewIssue = typeof issue.$inferInsert;
export type IssueAlias = typeof issueAlias.$inferSelect;
export type NewIssueAlias = typeof issueAlias.$inferInsert;
export type Label = typeof label.$inferSelect;
export type NewLabel = typeof label.$inferInsert;
export type IssueRelation = typeof issueRelation.$inferSelect;
export type NewIssueRelation = typeof issueRelation.$inferInsert;
export type IssueLabel = typeof issueLabel.$inferSelect;
export type NewIssueLabel = typeof issueLabel.$inferInsert;
export type Comment = typeof comment.$inferSelect;
/**
 * A personal access token (epic #403): the secret `tq_pat_<base64url>` is shown once at creation and only its SHA-256 is
 * stored, like a session. Valid while `revoked_at` is null and `expires_at` is in the future. `last_used_at` is written
 * at most once a minute. Server-only: it doesn't sync.
 */
export const apiToken = pgTable(
  'api_token',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /**
     * The one workspace the token reaches (#716). Null: it reaches none, ever. Migration 0062 gave every older token its
     * owner's workspace; an owner in none got null (`auth/api-token.service.ts`).
     */
    workspaceId: uuid().references(() => workspace.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    /** SHA-256 of the whole token, prefix included. */
    tokenHash: bytea().notNull(),
    scope: text().$type<ApiTokenScope>().notNull(),
    /** Required, at most a year after `created_at`. */
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastUsedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('api_token_token_hash_unique').on(t.tokenHash),
    index('api_token_user_id_idx').on(t.userId),
    index('api_token_workspace_id_idx').on(t.workspaceId),
    // The cleanup job's lookup (jobs/cleanup.ts).
    index('api_token_expires_at_idx').on(t.expiresAt),
    check('api_token_token_hash_check', sql`octet_length(${t.tokenHash}) = 32`),
    check('api_token_scope_check', isOneOf(t.scope, apiTokenScopeSchema.options)),
    check('api_token_name_check', sql`char_length(${t.name}) > 0 and ${isAtMost(t.name, API_TOKEN_NAME_MAX_LENGTH)}`),
    // After it was made and 365 days at most, plus a day for a leap year. The API refuses more than 365.
    check(
      'api_token_expires_at_check',
      sql`${t.expiresAt} > ${t.createdAt} and ${t.expiresAt} <= ${t.createdAt} + interval '366 days'`,
    ),
  ],
);

/**
 * A webhook (epic #56, P12 to P14): an owner's request to be told about changes of the workspace, or of one team
 * (`team_id` null is the whole workspace). It acts with `created_by`'s visibility at delivery (#443). The signing
 * secret is kept only encrypted (`secret_encrypted`, AES-256-GCM, see `webhook/webhook-secret.ts`) and shown once,
 * at creation and at a rotation. Server-only: it doesn't sync.
 */
export const webhook = pgTable(
  'webhook',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    /** The owner whose visibility the webhook acts with. */
    createdBy: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    url: text().notNull(),
    /**
     * The owners who last set the address and the secret, when somebody changed them after the webhook was made. Each
     * answers for the webhook beside its creator: when one of them is no longer an owner, it is turned off.
     */
    urlSetBy: uuid().references(() => user.id, { onDelete: 'restrict' }),
    secretSetBy: uuid().references(() => user.id, { onDelete: 'restrict' }),
    events: text().array().$type<WebhookEvent[]>().notNull(),
    /** What is sent (#707): Thrustq's JSON, or a message for a chat service. Never changes. */
    format: text().$type<WebhookFormat>().notNull().default('json'),
    /** A chat webhook sends issues of private projects and teams only when an owner chose it (#707). */
    includePrivate: boolean().notNull().default(false),
    /** Null: the whole workspace. */
    teamId: uuid(),
    /** `v1`, the 12-byte IV, the ciphertext and the 16-byte tag. Never leaves the server. */
    secretEncrypted: bytea().notNull(),
    enabled: boolean().notNull().default(true),
    /** Why the server turned it off. Null while enabled, and after a pause by an owner. */
    disabledReason: text(),
    /**
     * The `seq` of the last `change` of the workspace the delivery has read (#443): it looks at what is after it. Set at
     * the workspace's current `seq` when the webhook is made and when it is turned back on, so a webhook never replays
     * history. Null only on a row from before delivery existed: the first run starts it at the current `seq`.
     */
    changeSeq: bigint({ mode: 'number' }),
    /** Events in a row that failed every attempt (#443). Reset by one that is delivered; 20 turn the webhook off. */
    consecutiveFailures: integer().notNull().default(0),
    /** The receiver answered 429: no scheduled attempt is made before this time (#584). */
    heldUntil: timestamp({ withTimezone: true }),
    /** The first 429 since the last other answer (#584). After 24 hours of it, a 429 is an ordinary failure. */
    limitedSince: timestamp({ withTimezone: true }),
    /** A request of this webhook is being made, by any API instance, until then (#584). */
    sendingUntil: timestamp({ withTimezone: true }),
    /** The last request took long, so the webhook shares lanes with the other slow ones (#584). */
    slow: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('webhook_workspace_id_created_at_idx').on(t.workspaceId, t.createdAt),
    // The team, in the workspace of the webhook. A null `team_id` is not checked.
    foreignKey({
      name: 'webhook_team_fk',
      columns: [t.teamId, t.workspaceId],
      foreignColumns: [team.id, team.workspaceId],
    }).onDelete('restrict'),
    check('webhook_url_check', sql`char_length(${t.url}) between 1 and ${number(WEBHOOK_URL_MAX_LENGTH)}`),
    check(
      'webhook_events_check',
      sql`cardinality(${t.events}) between 1 and ${number(webhookEventSchema.options.length)}
        and ${t.events} <@ array[${sql.join(webhookEventSchema.options.map(literal), sql`, `)}]::text[]`,
    ),
    check('webhook_format_check', isOneOf(t.format, webhookFormatSchema.options)),
    check('webhook_secret_encrypted_check', sql`octet_length(${t.secretEncrypted}) > 0`),
    check('webhook_change_seq_check', sql`${t.changeSeq} is null or ${t.changeSeq} >= 0`),
    check('webhook_consecutive_failures_check', sql`${t.consecutiveFailures} >= 0`),
    check(
      'webhook_disabled_reason_check',
      sql`${t.disabledReason} is null or (not ${t.enabled} and ${isAtMost(t.disabledReason, WEBHOOK_DISABLED_REASON_MAX_LENGTH)})`,
    ),
  ],
);

/**
 * One attempt to deliver one event to one webhook (#443 writes and reads it; #440 only makes the table). `event_id` is
 * the id the receiver is sent, the same for every attempt of one event. A webhook's deliveries go with it.
 */
export const webhookDelivery = pgTable(
  'webhook_delivery',
  {
    id: id(),
    webhookId: uuid()
      .notNull()
      .references(() => webhook.id, { onDelete: 'cascade' }),
    eventId: uuid().notNull(),
    /** The event's `seq` in the workspace's change log, sent as `seq` (#584). Null for a ping and on older rows. */
    eventSeq: bigint({ mode: 'number' }),
    /** The event, or `ping` for a test event (#446). */
    eventType: text().$type<WebhookDeliveryEvent>().notNull(),
    /**
     * Where the attempt came from (#446): `schedule` (the change log, with its retries) or a manual `redeliver` or `ping`.
     * Only a scheduled attempt is retried and counts toward the failures in a row that turn a webhook off.
     */
    origin: text().$type<WebhookDeliveryOrigin>().notNull().default('schedule'),
    /** 1 for the first try. A manual send has the next free number of its event. */
    attempt: integer().notNull(),
    /** Null when there was no answer (a refused address, a timeout). */
    statusCode: integer(),
    /** A short description of why the attempt failed, never the secret or a signature. */
    error: text(),
    durationMs: integer(),
    /** When the request was made (#446). Null until then, and on a row from before the column. */
    attemptedAt: timestamp({ withTimezone: true }),
    /** When the next attempt is due: null once delivered or given up. */
    nextAttemptAt: timestamp({ withTimezone: true }),
    deliveredAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('webhook_delivery_webhook_id_event_id_attempt_unique').on(t.webhookId, t.eventId, t.attempt),
    index('webhook_delivery_webhook_id_created_at_idx').on(t.webhookId, t.createdAt),
    // The cleanup job's lookup (#527).
    index('webhook_delivery_created_at_idx').on(t.createdAt),
    // The retry pickup (#443): what is due, and not delivered.
    index('webhook_delivery_next_attempt_at_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.nextAttemptAt} is not null and ${t.deliveredAt} is null`),
    check('webhook_delivery_event_type_check', isOneOf(t.eventType, webhookDeliveryEventSchema.options)),
    check('webhook_delivery_origin_check', isOneOf(t.origin, webhookDeliveryOriginSchema.options)),
    check('webhook_delivery_attempt_check', sql`${t.attempt} >= 1`),
    check('webhook_delivery_status_code_check', sql`${t.statusCode} is null or ${t.statusCode} between 100 and 599`),
    check('webhook_delivery_duration_ms_check', sql`${t.durationMs} is null or ${t.durationMs} >= 0`),
  ],
);

// The import of issues from GitHub and Linear (docs/guides/import-in-app.md). Server-only: neither table syncs.

/**
 * One import a person started. The source's token is here only while the import needs it, always encrypted
 * (`import-secret.ts`): the database refuses a final status with a token left.
 */
export const issueImport = pgTable(
  'issue_import',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    /** Whose token it is and who the imported issues are made as. */
    createdBy: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    source: text().$type<ImportSourceKind>().notNull(),
    status: text().$type<ImportStatus>().notNull(),
    tokenEncrypted: bytea(),
    /** When the cleanup takes the token, whatever the import is doing. */
    tokenExpiresAt: timestamp({ withTimezone: true }),
    /** The repositories or teams the token can read. */
    containers: jsonb().$type<ImportContainer[]>().notNull(),
    containerId: text(),
    projectId: uuid().references(() => project.id, { onDelete: 'set null' }),
    mapping: jsonb().$type<StartDataImport>(),
    preview: jsonb().$type<ImportPreview>(),
    progress: jsonb().$type<ImportProgress>(),
    report: jsonb().$type<ImportReport>(),
    errorCode: text().$type<ImportErrorCode>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    finishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    check('issue_import_source_check', isOneOf(t.source, importSourceSchema.options)),
    check('issue_import_status_check', isOneOf(t.status, importStatusSchema.options)),
    check(
      'issue_import_token_check',
      sql`${t.status} not in ('done', 'failed', 'canceled') or ${t.tokenEncrypted} is null`,
    ),
    // One import of a workspace runs at a time.
    uniqueIndex('issue_import_running_unique').on(t.workspaceId).where(sql`${t.status} in ('scanning', 'importing')`),
    index('issue_import_workspace_id_index').on(t.workspaceId, t.createdAt),
  ],
);

/**
 * What an imported issue or comment is in its source, which is how importing again makes no duplicate. A link goes
 * with its issue: an issue removed for good is imported again. A comment's link stays when the comment is deleted,
 * so a deleted comment is not brought back.
 */
export const issueImportLink = pgTable(
  'issue_import_link',
  {
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    source: text().$type<ImportSourceKind>().notNull(),
    kind: text().$type<'issue' | 'comment'>().notNull(),
    externalId: text().notNull(),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'cascade' }),
    commentId: uuid(),
    /** The import that made the link. No key: the link outlives the import's row. */
    importId: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.source, t.kind, t.externalId] }),
    check('issue_import_link_source_check', isOneOf(t.source, importSourceSchema.options)),
    check('issue_import_link_kind_check', isOneOf(t.kind, ['issue', 'comment'])),
    index('issue_import_link_issue_id_index').on(t.issueId),
  ],
);

// The GitHub integration (#693; docs/guides/github.md). `issue_git_link` and `git_settings` sync; the other three are
// the server's own.

/**
 * The repository webhook of a workspace: one endpoint and one signing secret, which any number of repositories send to.
 * The secret is stored encrypted, as a webhook's is (`webhook-secret.ts`), with the integration's id in the additional
 * data.
 */
export const githubIntegration = pgTable(
  'github_integration',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    secretEncrypted: bytea().notNull(),
    /** Whether a push links its commits. */
    linkCommits: boolean().notNull().default(true),
    /** The owner who last connected it or made its secret: the actor of the Activity entries it writes. */
    createdBy: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    lastDeliveryAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('github_integration_workspace_id_unique').on(t.workspaceId)],
);

/**
 * The Sentry integration of a workspace (#707; docs/guides/sentry.md): one webhook URL, the client secret Sentry signs
 * with (encrypted, as a webhook's secret is) and the project its issues are made in. Server-only: it doesn't sync.
 */
export const sentryIntegration = pgTable(
  'sentry_integration',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    projectId: uuid()
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    /** Null until an owner enters it: every delivery is refused meanwhile. */
    secretEncrypted: bytea(),
    /** The owner who entered the secret: the creator of the issues. */
    createdBy: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    lastDeliveryAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('sentry_integration_workspace_id_unique').on(t.workspaceId)],
);

/** Which Sentry issues already have an issue here, so another alert of one makes none. */
export const sentryIssueLink = pgTable(
  'sentry_issue_link',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    /** Sentry's id of its issue. */
    externalId: text().notNull(),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('sentry_issue_link_workspace_id_external_id_unique').on(t.workspaceId, t.externalId),
    index('sentry_issue_link_issue_id_idx').on(t.issueId),
  ],
);

/**
 * What the server has seen of a pull request that was linked at least once: the row every delivery about it locks, and
 * the time of the newest one, so a late or replayed delivery changes nothing.
 */
export const githubPullRequest = pgTable(
  'github_pull_request',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    /** `owner/name`. */
    repository: text().notNull(),
    number: integer().notNull(),
    /** A review was asked for or given, since it was last a draft. */
    reviewRequested: boolean().notNull().default(false),
    /** It was merged, which nothing undoes: a delivery that says otherwise is from before. */
    merged: boolean().notNull().default(false),
    /** The branch it merges into, for the team's branch rules. */
    baseRef: text(),
    /** `pull_request.updated_at` of the newest delivery applied. */
    externalUpdatedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    // What only the GitHub App can read: the reviews and checks of the newest commit (`github-status.ts`).
    /** The installation that can read the repository, once a delivery of the app named it. */
    installationId: bigint({ mode: 'number' }),
    headSha: text(),
    review: text().$type<GitReviewState>(),
    checks: text().$type<GitChecksState>(),
    /** Set while the reviews and checks are to be read again. */
    statusDirtyAt: timestamp({ withTimezone: true }),
    statusAttempts: integer().notNull().default(0),
  },
  (t) => [unique('github_pull_request_key_unique').on(t.workspaceId, t.repository, t.number)],
);

/** A pull request or commit linked to an issue. Written by the deliveries of the GitHub webhook alone. */
export const issueGitLink = pgTable(
  'issue_git_link',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'cascade' }),
    kind: text().$type<GitLinkKind>().notNull(),
    relation: text().$type<GitLinkRelation>().notNull(),
    repository: text().notNull(),
    /** A pull request's number. */
    number: integer(),
    /** A commit's hash. */
    sha: text(),
    title: text().notNull(),
    url: text().notNull(),
    state: text().$type<GitLinkState>().notNull(),
    author: text(),
    branch: text(),
    review: text().$type<GitReviewState>(),
    checks: text().$type<GitChecksState>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Each pull request and commit is linked to an issue once. A null is distinct from a null, so each constraint
    // binds only its own kind.
    unique('issue_git_link_number_unique').on(t.issueId, t.repository, t.number),
    unique('issue_git_link_sha_unique').on(t.issueId, t.repository, t.sha),
    index('issue_git_link_pull_request_idx').on(t.workspaceId, t.repository, t.number),
    check('issue_git_link_kind_check', isOneOf(t.kind, gitLinkKindSchema.options)),
    check('issue_git_link_relation_check', isOneOf(t.relation, gitLinkRelationSchema.options)),
    check('issue_git_link_state_check', isOneOf(t.state, gitLinkStateSchema.options)),
    check('issue_git_link_review_check', isOneOf(t.review, gitReviewStateSchema.options)),
    check('issue_git_link_checks_check', isOneOf(t.checks, gitChecksStateSchema.options)),
    check(
      'issue_git_link_target_check',
      sql`(${t.kind} = 'pull_request' and ${t.number} is not null and ${t.sha} is null)
        or (${t.kind} = 'commit' and ${t.sha} is not null and ${t.number} is null)`,
    ),
  ],
);

// The GitHub App (docs/guides/github-app.md, docs/architecture/github-app.md). `issue_github` syncs; the others are the
// server's own.

/**
 * The GitHub App a workspace registered with the manifest flow: one per workspace, never shared. Its private key, client
 * secret and webhook secret are encrypted as a webhook's secret is (`github-app-secret.ts`) and never leave the API.
 */
export const githubApp = pgTable(
  'github_app',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    appId: bigint({ mode: 'number' }).notNull(),
    slug: text().notNull(),
    name: text().notNull(),
    /** The login of the account or organisation that owns the app. */
    ownerLogin: text().notNull(),
    htmlUrl: text().notNull(),
    clientId: text().notNull(),
    clientSecretEncrypted: bytea().notNull(),
    privateKeyEncrypted: bytea().notNull(),
    webhookSecretEncrypted: bytea().notNull(),
    linkCommits: boolean().notNull().default(true),
    linkComments: boolean().notNull().default(true),
    /** The owner who registered it or took it over: who the app writes as. */
    createdBy: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    lastDeliveryAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('github_app_workspace_id_unique').on(t.workspaceId)],
);

/** The `state` of a manifest or account redirect: stored hashed, for one person and one purpose, used once. */
export const githubState = pgTable(
  'github_state',
  {
    id: id(),
    stateHash: text().notNull(),
    purpose: text().$type<'manifest' | 'account'>().notNull(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    unique('github_state_state_hash_unique').on(t.stateHash),
    index('github_state_expires_at_idx').on(t.expiresAt),
    check('github_state_purpose_check', sql`${t.purpose} in ('manifest', 'account')`),
  ],
);

/** The GitHub account a member connected: how an assignee and a comment's writer are told. No token is kept. */
export const githubAccount = pgTable(
  'github_account',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** GitHub's id of the account: a login can be renamed and taken by someone else. */
    githubUserId: bigint({ mode: 'number' }).notNull(),
    login: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('github_account_workspace_id_user_id_unique').on(t.workspaceId, t.userId),
    unique('github_account_workspace_id_github_user_id_unique').on(t.workspaceId, t.githubUserId),
  ],
);

/** The issue sync of one repository with one project. */
export const githubSync = pgTable(
  'github_sync',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    appId: uuid()
      .notNull()
      .references(() => githubApp.id, { onDelete: 'cascade' }),
    installationId: bigint({ mode: 'number' }).notNull(),
    repositoryId: bigint({ mode: 'number' }).notNull(),
    /** `owner/name`, kept up with renames by the deliveries. */
    repository: text().notNull(),
    repositoryPrivate: boolean().notNull(),
    /** The owner set this up, or resumed it, knowing the repository is public. */
    publicAllowed: boolean().notNull(),
    projectId: uuid()
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    direction: text().$type<GithubSyncDirection>().notNull(),
    /** The installation no longer has the repository. */
    lostAccess: boolean().notNull().default(false),
    /** The last thing that could not be synced, for the owner. */
    problem: text(),
    /** The change log is read up to here. */
    changeSeq: bigint({ mode: 'number' }).notNull(),
    /** When GitHub was last asked what changed: deliveries it made meanwhile may have been lost. */
    sweptAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Set while nothing may be sent: what is written here meanwhile never is (`localSince` moves past it). */
    heldAt: timestamp({ withTimezone: true }),
    /** Issues and comments written in Thrustq before this never go to GitHub. */
    localSince: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('github_sync_workspace_id_repository_id_unique').on(t.workspaceId, t.repositoryId),
    uniqueIndex('github_sync_two_way_project_unique').on(t.projectId).where(sql`${t.direction} = 'two_way'`),
    index('github_sync_project_id_idx').on(t.projectId),
    check('github_sync_direction_check', isOneOf(t.direction, githubSyncDirectionSchema.options)),
  ],
);

/**
 * One GitHub issue and its Thrustq issue. Without an `issue_id` it is still to be brought over; without a `number` it is
 * still to be made on GitHub. An `unlinked` row stays so the issue is never brought over a second time.
 */
export const githubSyncedIssue = pgTable(
  'github_synced_issue',
  {
    id: id(),
    syncId: uuid()
      .notNull()
      .references(() => githubSync.id, { onDelete: 'cascade' }),
    issueId: uuid().references(() => issue.id, { onDelete: 'set null' }),
    number: integer(),
    /** What each side held when they were last brought together (`github-merge.ts`). */
    githubSnapshot: jsonb().$type<GithubSnapshot>(),
    localSnapshot: jsonb().$type<LocalSnapshot>(),
    unlinked: boolean().notNull().default(false),
    /** Set while a side may have changed. */
    dirtyAt: timestamp({ withTimezone: true }),
    attempts: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    unique('github_synced_issue_sync_id_number_unique').on(t.syncId, t.number),
    unique('github_synced_issue_issue_id_unique').on(t.issueId),
    index('github_synced_issue_dirty_idx').on(t.dirtyAt).where(sql`${t.dirtyAt} is not null`),
  ],
);

/** One comment and its copy. It belongs to the side that wrote it (`origin`). */
export const githubSyncedComment = pgTable(
  'github_synced_comment',
  {
    id: id(),
    syncedIssueId: uuid()
      .notNull()
      .references(() => githubSyncedIssue.id, { onDelete: 'cascade' }),
    /** No foreign key: the row outlives the comment, to tell that it was deleted. */
    commentId: uuid(),
    githubCommentId: bigint({ mode: 'number' }),
    origin: text().$type<'github' | 'thrustq'>().notNull(),
    /** The text last seen on each side. */
    githubBody: text(),
    localBody: text(),
    /** A copy was deleted: nothing is made again. */
    dropped: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    unique('github_synced_comment_comment_unique').on(t.syncedIssueId, t.commentId),
    unique('github_synced_comment_github_unique').on(t.syncedIssueId, t.githubCommentId),
    check('github_synced_comment_origin_check', sql`${t.origin} in ('github', 'thrustq')`),
  ],
);

/** The GitHub issue an issue is synced with, as the app shows it. Synced to clients. */
export const issueGithub = pgTable(
  'issue_github',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    issueId: uuid()
      .notNull()
      .references(() => issue.id, { onDelete: 'cascade' }),
    repository: text().notNull(),
    number: integer().notNull(),
    url: text().notNull(),
    author: text(),
    twoWay: boolean().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('issue_github_issue_id_unique').on(t.issueId)],
);

/** The one comment the app writes on a pull request or a commit, listing the issues it names. */
export const githubLinkback = pgTable(
  'github_linkback',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    appId: uuid()
      .notNull()
      .references(() => githubApp.id, { onDelete: 'cascade' }),
    installationId: bigint({ mode: 'number' }).notNull(),
    repository: text().notNull(),
    repositoryPrivate: boolean().notNull(),
    kind: text().$type<GitLinkKind>().notNull(),
    /** A pull request's number or a commit's hash. */
    ref: text().notNull(),
    commentId: bigint({ mode: 'number' }),
    /** What the comment says now, so an unchanged one is not written again. */
    body: text(),
    dirtyAt: timestamp({ withTimezone: true }),
    attempts: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    unique('github_linkback_target_unique').on(t.workspaceId, t.repository, t.kind, t.ref),
    index('github_linkback_dirty_idx').on(t.dirtyAt).where(sql`${t.dirtyAt} is not null`),
    check('github_linkback_kind_check', isOneOf(t.kind, gitLinkKindSchema.options)),
  ],
);

/** The workspace's branch name format, once an owner has set one. */
export const gitSettings = pgTable(
  'git_settings',
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    branchFormat: text().notNull(),
  },
  (t) => [
    unique('git_settings_workspace_id_unique').on(t.workspaceId),
    check('git_settings_branch_format_check', isAtMost(t.branchFormat, GIT_BRANCH_FORMAT_MAX_LENGTH)),
  ],
);

/** A team's status automation, once an owner has changed it. No row means `DEFAULT_GIT_AUTOMATION`. */
export const teamGitAutomation = pgTable('team_git_automation', {
  teamId: uuid()
    .primaryKey()
    .references(() => team.id, { onDelete: 'cascade' }),
  /** Validated by the shared `gitAutomationSchema` before it is written. */
  rules: jsonb().$type<GitAutomation>().notNull(),
  updatedAt: updatedAt(),
});

export type NewComment = typeof comment.$inferInsert;
export type ActivityEvent = typeof activityEvent.$inferSelect;
export type NewActivityEvent = typeof activityEvent.$inferInsert;
export type ActivityEventRef = typeof activityEventRef.$inferSelect;
export type NewActivityEventRef = typeof activityEventRef.$inferInsert;
export type AssignmentMarker = typeof assignmentMarker.$inferSelect;
export type NewAssignmentMarker = typeof assignmentMarker.$inferInsert;
export type SavedView = typeof savedView.$inferSelect;
export type NewSavedView = typeof savedView.$inferInsert;
export type Dashboard = typeof dashboard.$inferSelect;
export type NewDashboard = typeof dashboard.$inferInsert;
export type Notification = typeof notification.$inferSelect;
export type NewNotification = typeof notification.$inferInsert;
export type IssueReminder = typeof issueReminder.$inferSelect;
export type NewIssueReminder = typeof issueReminder.$inferInsert;
export type IssueSubscription = typeof issueSubscription.$inferSelect;
export type NewIssueSubscription = typeof issueSubscription.$inferInsert;
export type GroupCollapse = typeof groupCollapse.$inferSelect;
export type NewGroupCollapse = typeof groupCollapse.$inferInsert;
export type NotificationPreference = typeof notificationPreference.$inferSelect;
export type NewNotificationPreference = typeof notificationPreference.$inferInsert;
export type PageNotificationRow = typeof pageNotification.$inferSelect;
export type NewPageNotification = typeof pageNotification.$inferInsert;
export type PageSubscriptionRow = typeof pageSubscription.$inferSelect;
export type NewPageSubscription = typeof pageSubscription.$inferInsert;
export type WorkspaceCounter = typeof workspaceCounter.$inferSelect;
export type Change = typeof change.$inferSelect;
export type NewChange = typeof change.$inferInsert;
export type ClientMutationResult = typeof clientMutationResult.$inferSelect;
export type NewClientMutationResult = typeof clientMutationResult.$inferInsert;
export type SignInRequestRow = typeof signInRequest.$inferSelect;
export type NewSignInRequestRow = typeof signInRequest.$inferInsert;
export type Invitation = typeof invitation.$inferSelect;
export type NewInvitation = typeof invitation.$inferInsert;
export type RateLimitCounter = typeof rateLimitCounter.$inferSelect;
export type SessionRow = typeof session.$inferSelect;
export type ApiTokenRow = typeof apiToken.$inferSelect;
export type WebhookRow = typeof webhook.$inferSelect;
export type NewWebhookRow = typeof webhook.$inferInsert;
export type WebhookDeliveryRow = typeof webhookDelivery.$inferSelect;
export type IssueGitLink = typeof issueGitLink.$inferSelect;
export type NewWebhookDeliveryRow = typeof webhookDelivery.$inferInsert;
export type AttachmentRow = typeof attachment.$inferSelect;
export type Favorite = typeof favorite.$inferSelect;
export type IssueTemplate = typeof issueTemplate.$inferSelect;
export type NewFavorite = typeof favorite.$inferInsert;
export type DocumentRow = typeof document.$inferSelect;
export type DocumentCommentRow = typeof documentComment.$inferSelect;
export type DocumentVersionRow = typeof documentVersion.$inferSelect;
