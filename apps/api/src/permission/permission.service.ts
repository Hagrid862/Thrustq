import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { type CurrentUserWorkspace, isWorkspaceAdmin } from '@thrustq/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { type Client, isAnyUuid, type Transaction } from '../database/database.js';
import {
  type Issue,
  invitation,
  issue,
  type Project,
  project,
  projectMember,
  type Team,
  team,
  teamMember,
  user,
  visibleProject,
  type WorkspaceMember,
  webhook,
  workspace,
  workspaceMember,
} from '../database/schema.js';
import { peopleVisibleToGuest, projectVisibleTo, teamVisibleTo } from './visibility.js';

/** The person a request or mutation acts for, in the workspace it acts in. */
export interface Actor {
  readonly userId: string;
  readonly workspaceId: string;
}

// Postgres rejects a malformed UUID with an error (a 500). A malformed id can't name a row, so it is not found.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value: string) => UUID.test(value);

/** The rows a plain endpoint names whose workspace it then acts in (`actorOfRow`). */
const workspaceRows = { team, project, webhook, invitation };

/**
 * Who may see and change what: the permission rule of data-model.md. Every read and write path asks here (or filters
 * with the SQL in `visibility.ts`), and nothing else decides access.
 *
 * Every method takes the client to read with as its first argument: the mutation's `Transaction`, so the check and
 * the change see the same data and lost access is caught when the mutation runs (ADR 0002, "Writes re-checked"), or
 * `Db` for a plain read.
 *
 * The order of checks (sync-protocol.md): visibility first, then the role. Something the actor can't see, or that is
 * in another workspace, is `NotFoundException`, the same as something that doesn't exist. `ForbiddenException` only
 * for something they can see but their role doesn't allow.
 */
@Injectable()
export class PermissionService {
  /** The actor's current membership of their workspace, or null (never a member, or a former one). */
  async findMembership(client: Client, actor: Actor): Promise<WorkspaceMember | null> {
    if (!isUuid(actor.userId) || !isUuid(actor.workspaceId)) return null;
    const [row] = await client
      .select()
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.workspaceId, actor.workspaceId),
          eq(workspaceMember.userId, actor.userId),
          isNull(workspaceMember.removedAt),
        ),
      );
    return row ?? null;
  }

  /** Every workspace the person is a current member of, the one joined first first (`GET /api/auth/me`, #716). */
  async memberships(client: Client, userId: string): Promise<CurrentUserWorkspace[]> {
    if (!isUuid(userId)) return [];
    return client
      .select({
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        role: workspaceMember.role,
        logoId: workspace.logoId,
      })
      .from(workspaceMember)
      .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
      .where(and(eq(workspaceMember.userId, userId), isNull(workspaceMember.removedAt)))
      .orderBy(asc(workspaceMember.createdAt), asc(workspaceMember.id));
  }

  /**
   * The person acting in a workspace, for a plain endpoint that names no row of one (#716): the named workspace, or,
   * left out, the only one they are in. 404 when they are not a current member of it (or of any); 400 when they are in
   * several and named none, so nothing is done in a workspace they didn't mean.
   */
  async actingWorkspace(client: Client, userId: string, requested?: string): Promise<Actor> {
    const [workspaceId, second] = await this.currentWorkspaceIds(client, userId, requested);
    if (second) throw new BadRequestException('You are in several workspaces: pass workspace_id');
    if (!workspaceId) throw new NotFoundException();
    return { userId, workspaceId };
  }

  /**
   * The person acting in the workspace of a row they name (#716). It says nothing about what they may do there: the
   * checks that follow are what refuse a non-member (404, as for a row that doesn't exist).
   */
  async actorOfRow(client: Client, userId: string, kind: keyof typeof workspaceRows, id: string): Promise<Actor> {
    if (!isUuid(id)) throw new NotFoundException();
    // The four have the two columns read here.
    const table = workspaceRows[kind] as typeof team;
    const [row] = await client.select({ workspaceId: table.workspaceId }).from(table).where(eq(table.id, id));
    if (!row) throw new NotFoundException();
    return { userId, workspaceId: row.workspaceId };
  }

  /**
   * Where a person stands relative to a place they might be invited to (F2): `in_scope` when they are there already (any
   * member for the workspace; an owner everywhere; a team's members; for a project, whoever sees it), `in_workspace`
   * when they are in the workspace without that, `outside` when they are not a current member of it. Seeing a public team
   * is not being in it, so inviting such a person adds them.
   */
  async placementIn(
    client: Client,
    workspaceId: string,
    userId: string,
    place: { teamId: string | null; project: Pick<Project, 'id'> | null },
  ): Promise<'in_scope' | 'in_workspace' | 'outside'> {
    const actor = { userId, workspaceId };
    const membership = await this.findMembership(client, actor);
    if (!membership) return 'outside';
    if (membership.role === 'owner' || !place.teamId) return 'in_scope';
    if (place.project) {
      return (await this.canSeeProject(client, actor, place.project.id)) ? 'in_scope' : 'in_workspace';
    }
    const [inTeam] = await client
      .select({ id: teamMember.id })
      .from(teamMember)
      .where(and(eq(teamMember.teamId, place.teamId), eq(teamMember.userId, userId)));
    return inTeam ? 'in_scope' : 'in_workspace';
  }

  /**
   * The ids of the workspaces the person is a current member of, in id order; with `workspaceId`, that one if they are a
   * member of it and none otherwise. For what acts for a person with no request, such as the unsubscribe link (#445).
   */
  async currentWorkspaceIds(client: Client, userId: string, workspaceId?: string): Promise<string[]> {
    if (!isUuid(userId) || (workspaceId !== undefined && !isUuid(workspaceId))) return [];
    const rows = await client
      .select({ workspaceId: workspaceMember.workspaceId })
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.userId, userId),
          isNull(workspaceMember.removedAt),
          ...(workspaceId === undefined ? [] : [eq(workspaceMember.workspaceId, workspaceId)]),
        ),
      )
      .orderBy(asc(workspaceMember.workspaceId));
    return rows.map((row) => row.workspaceId);
  }

  /**
   * Whether the person may see a stored picture (#700). An avatar: their own, or that of someone who is or was in a
   * workspace they are a current member of (former members are still named there); for a guest, only of the people they
   * may know of (`visiblePeople`). A logo: of a workspace they are a current member of. No workspace in the actor: a
   * picture's address names none.
   */
  async canSeePicture(client: Client, userId: string, pictureId: string): Promise<boolean> {
    if (!isUuid(userId) || !isUuid(pictureId)) return false;
    const { rows } = await client.execute(sql`
      select 1
      where exists (select 1 from ${user} where ${user.avatarId} = ${pictureId} and ${user.id} = ${userId})
        or exists (
          select 1 from ${workspaceMember} as mine
          join ${workspace} on ${workspace.id} = mine.workspace_id
          where mine.user_id = ${userId} and mine.removed_at is null
            and (
              ${workspace.logoId} = ${pictureId}
              or exists (
                select 1 from ${workspaceMember} as theirs
                join ${user} on ${user.id} = theirs.user_id
                where theirs.workspace_id = mine.workspace_id and ${user.avatarId} = ${pictureId}
                  and (mine.role <> 'guest' or theirs.user_id in (${peopleVisibleToGuest(userId, sql`mine.workspace_id`)}))
              )
            )
        )`);
    return rows.length > 0;
  }

  /** The actor is a current member of the workspace; else not found, as if the workspace didn't exist. */
  async assertMember(client: Client, actor: Actor): Promise<WorkspaceMember> {
    const membership = await this.findMembership(client, actor);
    if (!membership) throw new NotFoundException();
    return membership;
  }

  /** The actor is a current owner or admin. Not found if they aren't a member; forbidden for a member or a guest. */
  async assertAdmin(client: Client, actor: Actor): Promise<WorkspaceMember> {
    const membership = await this.assertMember(client, actor);
    if (!isWorkspaceAdmin(membership.role)) throw new ForbiddenException();
    return membership;
  }

  /** The actor is a current member who is not a guest: what changes the whole workspace's vocabulary, such as labels. */
  async assertNotGuest(client: Client, actor: Actor): Promise<WorkspaceMember> {
    const membership = await this.assertMember(client, actor);
    if (membership.role === 'guest') throw new ForbiddenException();
    return membership;
  }

  /**
   * The ids of the people the actor may know of, or `null` for everyone in the workspace: only a guest is limited
   * (docs/architecture/permissions.md, "Guests and people").
   */
  async visiblePeople(client: Client, actor: Actor): Promise<ReadonlySet<string> | null> {
    const membership = await this.assertMember(client, actor);
    if (membership.role !== 'guest') return null;
    const { rows } = await client.execute<{ user_id: string }>(peopleVisibleToGuest(actor.userId, actor.workspaceId));
    return new Set(rows.map((row) => row.user_id));
  }

  /** The actor is a current owner of the workspace. Not found if they aren't a member; forbidden if a member. */
  async assertOwner(client: Client, actor: Actor): Promise<WorkspaceMember> {
    const membership = await this.assertMember(client, actor);
    if (membership.role !== 'owner') throw new ForbiddenException();
    return membership;
  }

  /**
   * Which of `userIds` are current members of the workspace, each membership locked `for share` until the commit, in
   * id order. For a rule about other people (a new team member): a removal from the workspace then waits for the
   * mutation, so the check can't go stale before it commits (README, "Concurrency").
   */
  async lockCurrentMembers(tx: Transaction, workspaceId: string, userIds: readonly string[]): Promise<string[]> {
    const ids = [...new Set(userIds)].filter(isUuid);
    if (ids.length === 0 || !isUuid(workspaceId)) return [];
    const rows = await tx
      .select({ userId: workspaceMember.userId })
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.workspaceId, workspaceId),
          isAnyUuid(workspaceMember.userId, ids),
          isNull(workspaceMember.removedAt),
        ),
      )
      .orderBy(workspaceMember.userId)
      .for('share');
    return rows.map((row) => row.userId);
  }

  /** The roles of those of `userIds` who are current members of the workspace, by user id. */
  async currentRoles(
    client: Client,
    workspaceId: string,
    userIds: readonly string[],
  ): Promise<Map<string, WorkspaceMember['role']>> {
    const ids = [...new Set(userIds)].filter(isUuid);
    if (ids.length === 0 || !isUuid(workspaceId)) return new Map();
    const rows = await client
      .select({ userId: workspaceMember.userId, role: workspaceMember.role })
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.workspaceId, workspaceId),
          isNull(workspaceMember.removedAt),
          isAnyUuid(workspaceMember.userId, ids),
        ),
      );
    return new Map(rows.map((row) => [row.userId, row.role]));
  }

  /** The project, if it is in the actor's workspace and they can see it. Archived projects stay visible. */
  async findVisibleProject(client: Client, actor: Actor, projectId: string): Promise<Project | null> {
    if (!isUuid(projectId) || !isUuid(actor.userId) || !isUuid(actor.workspaceId)) return null;
    const [row] = await client
      .select()
      .from(project)
      .where(
        and(
          eq(project.id, projectId),
          eq(project.workspaceId, actor.workspaceId),
          projectVisibleTo(actor.userId, project.id),
        ),
      );
    return row ?? null;
  }

  async canSeeProject(client: Client, actor: Actor, projectId: string): Promise<boolean> {
    return (await this.findVisibleProject(client, actor, projectId)) !== null;
  }

  /** The project, or not found. Also the check for an assignee: pass them as the actor. */
  async assertCanSeeProject(client: Client, actor: Actor, projectId: string): Promise<Project> {
    const row = await this.findVisibleProject(client, actor, projectId);
    if (!row) throw new NotFoundException();
    return row;
  }

  /** The team, if it is in the actor's workspace and they can see it (`teamVisibleTo`). */
  async findVisibleTeam(client: Client, actor: Actor, teamId: string): Promise<Team | null> {
    if (!isUuid(teamId) || !isUuid(actor.userId) || !isUuid(actor.workspaceId)) return null;
    const [row] = await client
      .select()
      .from(team)
      .where(and(eq(team.id, teamId), eq(team.workspaceId, actor.workspaceId), teamVisibleTo(actor.userId, team.id)));
    return row ?? null;
  }

  async canSeeTeam(client: Client, actor: Actor, teamId: string): Promise<boolean> {
    return (await this.findVisibleTeam(client, actor, teamId)) !== null;
  }

  async assertCanSeeTeam(client: Client, actor: Actor, teamId: string): Promise<Team> {
    const row = await this.findVisibleTeam(client, actor, teamId);
    if (!row) throw new NotFoundException();
    return row;
  }

  /**
   * The issue, if the actor can see its **current** project, in their workspace. An issue in the trash is not found,
   * except for what deals with the trash itself (`includeDeleted`).
   */
  async findVisibleIssue(
    client: Client,
    actor: Actor,
    issueId: string,
    { includeDeleted = false }: { includeDeleted?: boolean } = {},
  ): Promise<Issue | null> {
    if (!isUuid(issueId) || !isUuid(actor.userId) || !isUuid(actor.workspaceId)) return null;
    const [row] = await client
      .select({ issue })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(
        and(
          eq(issue.id, issueId),
          eq(project.workspaceId, actor.workspaceId),
          projectVisibleTo(actor.userId, issue.projectId),
          includeDeleted ? undefined : isNull(issue.deletedAt),
        ),
      );
    return row?.issue ?? null;
  }

  async canSeeIssue(client: Client, actor: Actor, issueId: string): Promise<boolean> {
    return (await this.findVisibleIssue(client, actor, issueId)) !== null;
  }

  async assertCanSeeIssue(
    client: Client,
    actor: Actor,
    issueId: string,
    options?: { includeDeleted?: boolean },
  ): Promise<Issue> {
    const row = await this.findVisibleIssue(client, actor, issueId, options);
    if (!row) throw new NotFoundException();
    return row;
  }

  /** Every project of the workspace the actor can see, archived ones too. For bootstrap and purge. */
  async visibleProjectIds(client: Client, actor: Actor): Promise<string[]> {
    if (!isUuid(actor.userId) || !isUuid(actor.workspaceId)) return [];
    const rows = await client
      .select({ id: project.id })
      .from(project)
      .where(and(eq(project.workspaceId, actor.workspaceId), projectVisibleTo(actor.userId, project.id)))
      .orderBy(project.id);
    return rows.map((row) => row.id);
  }

  /**
   * The people who can see the project now, in id order: the owners, and its team or its members. For an access
   * change: the ones in the list before and not after are the ones who lose access.
   */
  async projectViewerIds(client: Client, projectId: string): Promise<string[]> {
    if (!isUuid(projectId)) return [];
    const rows = await client
      .select({ userId: visibleProject.userId })
      .from(visibleProject)
      .where(eq(visibleProject.projectId, projectId))
      .orderBy(visibleProject.userId);
    return rows.map((row) => row.userId);
  }

  /** Every team of the workspace the actor can see. For bootstrap and purge. */
  async visibleTeamIds(client: Client, actor: Actor): Promise<string[]> {
    if (!isUuid(actor.userId) || !isUuid(actor.workspaceId)) return [];
    const rows = await client
      .select({ id: team.id })
      .from(team)
      .where(and(eq(team.workspaceId, actor.workspaceId), teamVisibleTo(actor.userId, team.id)))
      .orderBy(team.id);
    return rows.map((row) => row.id);
  }

  /**
   * Everyone who has been in the workspace, former members too (`removedAt` set), in the order they joined. For the
   * owner's export: issues, comments and Activity still name people who have left.
   */
  async listMembers(client: Client, workspaceId: string): Promise<WorkspaceMemberWithUser[]> {
    if (!isUuid(workspaceId)) return [];
    return client
      .select({
        userId: workspaceMember.userId,
        email: user.email,
        name: user.name,
        role: workspaceMember.role,
        joinedAt: workspaceMember.createdAt,
        removedAt: workspaceMember.removedAt,
      })
      .from(workspaceMember)
      .innerJoin(user, eq(user.id, workspaceMember.userId))
      .where(eq(workspaceMember.workspaceId, workspaceId))
      .orderBy(asc(workspaceMember.createdAt), asc(workspaceMember.id));
  }

  /**
   * The names of those of `userIds` who are current members of the workspace, by id (a member without a name is
   * `null`). Someone who has left, or was never in it, is not in the map: their name is not for the workspace to read
   * any more. For the people an issue endpoint shows.
   */
  async currentMemberNames(
    client: Client,
    workspaceId: string,
    userIds: readonly string[],
  ): Promise<Map<string, string | null>> {
    const names = new Map<string, string | null>();
    const ids = [...new Set(userIds)].filter(isUuid);
    if (ids.length === 0 || !isUuid(workspaceId)) return names;
    const rows = await client
      .select({ id: user.id, name: user.name })
      .from(workspaceMember)
      .innerJoin(user, eq(user.id, workspaceMember.userId))
      .where(
        and(
          eq(workspaceMember.workspaceId, workspaceId),
          isNull(workspaceMember.removedAt),
          isAnyUuid(workspaceMember.userId, ids),
        ),
      );
    for (const row of rows) names.set(row.id, row.name);
    return names;
  }

  /** Whether `userId` is listed on the team. A workspace owner who sees it without being listed is not. */
  async isTeamMember(client: Client, userId: string, teamId: string): Promise<boolean> {
    const [row] = await client
      .select({ id: teamMember.id })
      .from(teamMember)
      .where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, userId)));
    return row !== undefined;
  }

  /** The people in each of `teamIds`, by team, in id order. A team without members is left out. For the export. */
  async teamMemberIds(client: Client, teamIds: readonly string[]): Promise<Map<string, string[]>> {
    const rows =
      teamIds.length === 0
        ? []
        : await client
            .select({ teamId: teamMember.teamId, userId: teamMember.userId })
            .from(teamMember)
            .where(isAnyUuid(teamMember.teamId, teamIds))
            .orderBy(teamMember.teamId, teamMember.userId);
    return groupIds(rows, (row) => row.teamId);
  }

  /** The people listed on each of `projectIds` (a private project's members), by project. For the export. */
  async projectMemberIds(client: Client, projectIds: readonly string[]): Promise<Map<string, string[]>> {
    const rows =
      projectIds.length === 0
        ? []
        : await client
            .select({ projectId: projectMember.projectId, userId: projectMember.userId })
            .from(projectMember)
            .where(isAnyUuid(projectMember.projectId, projectIds))
            .orderBy(projectMember.projectId, projectMember.userId);
    return groupIds(rows, (row) => row.projectId);
  }
}

/** A person of the workspace as `listMembers` gives them. */
export interface WorkspaceMemberWithUser {
  userId: string;
  email: string;
  name: string | null;
  role: WorkspaceMember['role'];
  joinedAt: Date;
  removedAt: Date | null;
}

function groupIds<T extends { userId: string }>(rows: readonly T[], key: (row: T) => string): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const row of rows) {
    const list = grouped.get(key(row)) ?? [];
    list.push(row.userId);
    grouped.set(key(row), list);
  }
  return grouped;
}
