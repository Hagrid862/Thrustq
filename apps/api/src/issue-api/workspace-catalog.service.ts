import { Injectable } from '@nestjs/common';
import {
  type CycleList,
  type CycleListQuery,
  compareTeamStatuses,
  issuePrioritySchema,
  issueStatusSchema,
  type LabelList,
  type MemberList,
  type ProjectList,
  type StatusList,
  type TeamList,
  utcDate,
} from '@thrustq/shared';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { Database, isAnyUuid } from '../database/database.js';
import { cycle, label, project, team, teamStatus } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { projectVisibleTo, teamVisibleTo } from '../permission/visibility.js';

const STATUS_NAMES = {
  triage: 'Triage',
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In Progress',
  in_review: 'In Review',
  done: 'Done',
  canceled: 'Canceled',
  duplicate: 'Duplicate',
} as const;

const PRIORITY_NAMES = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'No priority' } as const;

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The cycles that are running today (`yes`), or the ones that are not. `today` is a UTC date. */
const running = (yes: boolean, today: string) => {
  const inside = sql`(${cycle.startsOn} <= ${today}::date and ${cycle.endsOn} >= ${today}::date)`;
  return yes ? inside : sql`not ${inside}`;
};

/** The finished, running or coming cycles, as `cycleStage` of shared reads them. */
const staged = (state: 'past' | 'current' | 'upcoming', today: string) => {
  if (state === 'current') return running(true, today);
  return state === 'past' ? sql`${cycle.endsOn} < ${today}::date` : sql`${cycle.startsOn} > ${today}::date`;
};

/**
 * The lists a client needs to name things in a write: the teams, projects, people and labels of a workspace, and the
 * fixed statuses and priorities. Teams and projects are filtered by `teamVisibleTo` and `projectVisibleTo`, the sync
 * pull's own filters; the people and labels of a workspace are what the caller receives in a pull (a guest, only the
 * people of their teams). 404 when the caller is not a current member of the workspace.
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
        .select({
          id: team.id,
          name: team.name,
          defaultProjectId: team.defaultProjectId,
          access: team.access,
          parentId: team.parentId,
          estimateScale: team.estimateScale,
          createdAt: team.createdAt,
        })
        .from(team)
        .where(and(eq(team.workspaceId, workspaceId), teamVisibleTo(userId, team.id)))
        .orderBy(asc(team.name), asc(team.id));
      return {
        teams: rows.map((row) => ({
          id: row.id,
          name: row.name,
          default_project_id: row.defaultProjectId,
          access: row.access,
          parent_id: row.parentId,
          estimate_scale: row.estimateScale,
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

  /**
   * The cycles of the teams the caller can see (`teamVisibleTo`, the pull's filter for team rows: a team's members and
   * the workspace's owners), newest first within a team. A team the caller can't see has none in the answer, and naming
   * it in `team_id` is an empty list, as for the projects. `current` keeps the running cycle of each team (today in UTC),
   * `state` the past, running or coming ones.
   */
  cycles(userId: string, workspaceId: string, query: CycleListQuery): Promise<CycleList> {
    return this.database.snapshot(async (tx) => {
      await this.permissions.assertMember(tx, { userId, workspaceId });
      const today = utcDate(new Date());
      const rows = await tx
        .select({
          id: cycle.id,
          teamId: cycle.teamId,
          number: cycle.number,
          name: cycle.name,
          description: cycle.description,
          startsOn: cycle.startsOn,
          endsOn: cycle.endsOn,
          createdAt: cycle.createdAt,
        })
        .from(cycle)
        .innerJoin(team, eq(team.id, cycle.teamId))
        .where(
          and(
            eq(cycle.workspaceId, workspaceId),
            teamVisibleTo(userId, cycle.teamId),
            query.team_id === undefined ? undefined : isAnyUuid(cycle.teamId, query.team_id.split(',')),
            query.current === undefined ? undefined : running(query.current === 'true', today),
            query.state === undefined ? undefined : staged(query.state, today),
          ),
        )
        .orderBy(asc(team.name), asc(cycle.teamId), desc(cycle.number));
      return {
        cycles: rows.map((row) => ({
          id: row.id,
          team_id: row.teamId,
          number: row.number,
          name: row.name,
          description: row.description,
          starts_on: row.startsOn,
          ends_on: row.endsOn,
          current: row.startsOn <= today && today <= row.endsOn,
          created_at: row.createdAt.toISOString(),
        })),
      };
    });
  }

  members(userId: string, workspaceId: string): Promise<MemberList> {
    return this.database.snapshot(async (tx) => {
      const actor: Actor = { userId, workspaceId };
      // `null` unless the caller is a guest, who knows only the people of their teams.
      const known = await this.permissions.visiblePeople(tx, actor);
      // Current members only: someone who has left is not listed, and keeps no name or address in the answer.
      const people = await this.permissions.listMembers(tx, workspaceId);
      return {
        members: people
          .filter((person) => person.removedAt === null && (known === null || known.has(person.userId)))
          .map((person) => ({ user_id: person.userId, name: person.name, email: person.email, role: person.role })),
      };
    });
  }

  labels(userId: string, workspaceId: string): Promise<LabelList> {
    return this.database.snapshot(async (tx) => {
      await this.permissions.assertMember(tx, { userId, workspaceId });
      const rows = await tx
        .select({
          id: label.id,
          name: label.name,
          color: label.color,
          description: label.description,
          parent_id: label.parentId,
          is_group: label.isGroup,
        })
        .from(label)
        .where(eq(label.workspaceId, workspaceId))
        .orderBy(asc(label.name), asc(label.id));
      return { labels: rows };
    });
  }

  statuses(userId: string, workspaceId: string): Promise<StatusList> {
    return this.database.snapshot(async (tx) => {
      await this.permissions.assertMember(tx, { userId, workspaceId });
      // A status's name says as much as its team's: only the teams the caller can see, as for `teams`.
      const rows = await tx
        .select({
          id: teamStatus.id,
          teamId: teamStatus.teamId,
          category: teamStatus.category,
          name: teamStatus.name,
          color: teamStatus.color,
          position: teamStatus.position,
        })
        .from(teamStatus)
        .where(and(eq(teamStatus.workspaceId, workspaceId), teamVisibleTo(userId, teamStatus.teamId)));
      rows.sort((a, b) => compareText(a.teamId, b.teamId) || compareTeamStatuses(a, b));
      return {
        statuses: issueStatusSchema.options.map((id) => ({ id, name: STATUS_NAMES[id] })),
        priorities: issuePrioritySchema.options.map((id) => ({ id, name: PRIORITY_NAMES[id] })),
        team_statuses: rows.map((row) => ({
          id: row.id,
          team_id: row.teamId,
          category: row.category,
          name: row.name,
          color: row.color,
        })),
      };
    });
  }
}
