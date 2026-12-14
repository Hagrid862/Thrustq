import { Injectable } from '@nestjs/common';
import {
  issuePrioritySchema,
  issueStatusSchema,
  type LabelList,
  type MemberList,
  type ProjectList,
  type StatusList,
  type TeamList,
} from '@thrustq/shared';
import { and, asc, eq } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { label, project, team } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { projectVisibleTo, teamVisibleTo } from '../permission/visibility.js';

const STATUS_NAMES = {
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In Progress',
  in_review: 'In Review',
  done: 'Done',
  canceled: 'Canceled',
} as const;

const PRIORITY_NAMES = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'No priority' } as const;

/**
 * The lists a client needs to name things in a write: the teams, projects, people and labels of a workspace, and the
 * fixed statuses and priorities. Teams and projects are filtered by `teamVisibleTo` and `projectVisibleTo`, the sync
 * pull's own filters; the people and labels of a workspace are what every current member receives in a pull. 404 when
 * the caller is not a current member of the workspace.
 */
@Injectable()
export class WorkspaceCatalog {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
  ) {}

  teams(userId: string, workspaceId: string): Promise<TeamList> {
    return this.database.snapshot(async (tx) => {
      await this.permissions.assertMember(tx, { userId, workspaceId });
      const rows = await tx
        .select({ id: team.id, name: team.name, defaultProjectId: team.defaultProjectId, createdAt: team.createdAt })
        .from(team)
        .where(and(eq(team.workspaceId, workspaceId), teamVisibleTo(userId, team.id)))
        .orderBy(asc(team.name), asc(team.id));
      return {
        teams: rows.map((row) => ({
          id: row.id,
          name: row.name,
          default_project_id: row.defaultProjectId,
          created_at: row.createdAt.toISOString(),
        })),
      };
    });
  }

  projects(userId: string, workspaceId: string, teamId?: string): Promise<ProjectList> {
    return this.database.snapshot(async (tx) => {
      await this.permissions.assertMember(tx, { userId, workspaceId });
      const rows = await tx
        .select({
          id: project.id,
          teamId: project.teamId,
          name: project.name,
          prefix: project.prefix,
          access: project.access,
          archivedAt: project.archivedAt,
          createdAt: project.createdAt,
        })
        .from(project)
        .where(
          and(
            eq(project.workspaceId, workspaceId),
            projectVisibleTo(userId, project.id),
            teamId === undefined ? undefined : eq(project.teamId, teamId),
          ),
        )
        .orderBy(asc(project.prefix), asc(project.id));
      return {
        projects: rows.map((row) => ({
          id: row.id,
          team_id: row.teamId,
          name: row.name,
          prefix: row.prefix,
          access: row.access,
          archived: row.archivedAt !== null,
          created_at: row.createdAt.toISOString(),
        })),
      };
    });
  }

  members(userId: string, workspaceId: string): Promise<MemberList> {
    return this.database.snapshot(async (tx) => {
      const actor: Actor = { userId, workspaceId };
      await this.permissions.assertMember(tx, actor);
      // Current members only: someone who has left is not listed, and keeps no name or address in the answer.
      const people = await this.permissions.listMembers(tx, workspaceId);
      return {
        members: people
          .filter((person) => person.removedAt === null)
          .map((person) => ({ user_id: person.userId, name: person.name, email: person.email, role: person.role })),
      };
    });
  }

  labels(userId: string, workspaceId: string): Promise<LabelList> {
    return this.database.snapshot(async (tx) => {
      await this.permissions.assertMember(tx, { userId, workspaceId });
      const rows = await tx
        .select({ id: label.id, name: label.name, color: label.color })
        .from(label)
        .where(eq(label.workspaceId, workspaceId))
        .orderBy(asc(label.name), asc(label.id));
      return { labels: rows };
    });
  }

  async statuses(userId: string, workspaceId: string): Promise<StatusList> {
    await this.permissions.assertMember(this.database.db, { userId, workspaceId });
    return {
      statuses: issueStatusSchema.options.map((id) => ({ id, name: STATUS_NAMES[id] })),
      priorities: issuePrioritySchema.options.map((id) => ({ id, name: PRIORITY_NAMES[id] })),
    };
  }
}
