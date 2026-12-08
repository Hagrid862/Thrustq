import {
  NAME_MAX_LENGTH,
  PROJECT_PREFIX_PATTERN,
  type ProjectAccess,
  projectAccessSchema,
  WORKSPACE_SLUG_PATTERN,
  type WorkspaceRole,
  workspaceRoleSchema,
} from '@thrustq/shared';
import { type SQL, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  foreignKey,
  index,
  integer,
  type PgTableExtraConfigValue,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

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

/** 1–80 characters after trimming. Passes when the column is null. */
const isName = (column: AnyPgColumn): SQL =>
  sql`char_length(btrim(${column}, E' \\t\\n\\r')) between 1 and ${sql.raw(String(NAME_MAX_LENGTH))}`;

/** A person's account. Not tied to a workspace (D13). */
export const user = pgTable(
  'user',
  {
    id: id(),
    /** Stored trimmed and lowercased: the writer does that. */
    email: text().notNull(),
    name: text(),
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
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('team_default_project_id_unique').on(t.defaultProjectId),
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

export type User = typeof user.$inferSelect;
export type NewUser = typeof user.$inferInsert;
export type Workspace = typeof workspace.$inferSelect;
export type NewWorkspace = typeof workspace.$inferInsert;
export type WorkspaceMember = typeof workspaceMember.$inferSelect;
export type NewWorkspaceMember = typeof workspaceMember.$inferInsert;
export type Team = typeof team.$inferSelect;
export type NewTeam = typeof team.$inferInsert;
export type TeamMember = typeof teamMember.$inferSelect;
export type NewTeamMember = typeof teamMember.$inferInsert;
export type Project = typeof project.$inferSelect;
export type NewProject = typeof project.$inferInsert;
export type ProjectMember = typeof projectMember.$inferSelect;
export type NewProjectMember = typeof projectMember.$inferInsert;
