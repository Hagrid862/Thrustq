import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { type Client, isAnyUuid, type Transaction } from '../database/database.js';
import {
  type Issue,
  issue,
  type Project,
  project,
  type Team,
  team,
  visibleProject,
  type WorkspaceMember,
  workspace,
  workspaceMember,
} from '../database/schema.js';
import { projectVisibleTo, teamVisibleTo } from './visibility.js';

/** The person a request or mutation acts for, in the workspace it acts in. */
export interface Actor {
  readonly userId: string;
  readonly workspaceId: string;
}

// Postgres rejects a malformed UUID with an error (a 500). A malformed id can't name a row, so it is not found.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value: string) => UUID.test(value);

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

  /**
   * The workspace `userId` is a current member of, with their role, or null (`GET /api/auth/me`). One per person in
   * the MVP (D13); should there ever be more, the oldest membership.
   */
  async currentWorkspace(
    client: Client,
    userId: string,
  ): Promise<{ id: string; name: string; slug: string; role: WorkspaceMember['role'] } | null> {
    if (!isUuid(userId)) return null;
    const [row] = await client
      .select({ id: workspace.id, name: workspace.name, slug: workspace.slug, role: workspaceMember.role })
      .from(workspaceMember)
      .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
      .where(and(eq(workspaceMember.userId, userId), isNull(workspaceMember.removedAt)))
      .orderBy(asc(workspaceMember.createdAt), asc(workspaceMember.id))
      .limit(1);
    return row ?? null;
  }

  /** The actor is a current member of the workspace; else not found, as if the workspace didn't exist. */
  async assertMember(client: Client, actor: Actor): Promise<WorkspaceMember> {
    const membership = await this.findMembership(client, actor);
    if (!membership) throw new NotFoundException();
    return membership;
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

  /** The team, if it is in the actor's workspace and they can see it: an owner, or a member of the team. */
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

  /** The issue, if the actor can see its **current** project, in their workspace. */
  async findVisibleIssue(client: Client, actor: Actor, issueId: string): Promise<Issue | null> {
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
        ),
      );
    return row?.issue ?? null;
  }

  async canSeeIssue(client: Client, actor: Actor, issueId: string): Promise<boolean> {
    return (await this.findVisibleIssue(client, actor, issueId)) !== null;
  }

  async assertCanSeeIssue(client: Client, actor: Actor, issueId: string): Promise<Issue> {
    const row = await this.findVisibleIssue(client, actor, issueId);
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
}
