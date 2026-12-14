import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  comment,
  issue,
  project,
  projectMember,
  teamMember,
  visibleProject,
  visibleTeam,
  workspaceMember,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssue,
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspaceMember,
  takeIssueNumber,
} from '../test/factories.js';
import { createLeakFixture, expectNoLeak, isNotFound, type LeakFixture } from '../test/leak.js';
import { type Actor, PermissionService } from './permission.service.js';
import { issueVisibleTo, projectVisibleTo, scopeVisibleTo } from './visibility.js';

const permissions = new PermissionService();

describe.runIf(hasTestDatabase)('permission rule', () => {
  const database = setupTestDatabase();
  let fixture: LeakFixture;

  beforeAll(async () => {
    fixture = await createLeakFixture(database.db);
  });

  const visibleIds = (actor: Actor) => permissions.visibleProjectIds(database.db, actor);
  const canSee = (actor: Actor, projectId: string) => permissions.canSeeProject(database.db, actor, projectId);

  describe('the views', () => {
    it('give one row per project and person who can see it', async () => {
      const rows = await database.db
        .select()
        .from(visibleProject)
        .where(eq(visibleProject.projectId, fixture.private.project.id));
      const { owner, projectMember } = fixture.viewers;
      expect(rows.map((row) => row.userId).sort()).toEqual([owner.actor.userId, projectMember.actor.userId].sort());
    });

    it('give the team to its members and the owners', async () => {
      const rows = await database.db.select().from(visibleTeam).where(eq(visibleTeam.teamId, fixture.team.id));
      const { owner, teamMember, projectMember } = fixture.viewers;
      expect(rows.map((row) => row.userId).sort()).toEqual(
        [owner, teamMember, projectMember].map((viewer) => viewer.actor.userId).sort(),
      );
    });
  });

  describe('projects', () => {
    it('shows a public project to its team, and not the private one', async () => {
      const { actor } = fixture.viewers.teamMember;
      expect(await canSee(actor, fixture.public.project.id)).toBe(true);
      expect(await canSee(actor, fixture.private.project.id)).toBe(false);
    });

    it('shows nothing to a workspace member outside the team', async () => {
      const { actor } = fixture.viewers.nonMember;
      expect(await visibleIds(actor)).toEqual([]);
      expect(await permissions.visibleTeamIds(database.db, actor)).toEqual([]);
    });

    it('shows a private project only to its project members', async () => {
      expect(await canSee(fixture.viewers.projectMember.actor, fixture.private.project.id)).toBe(true);
      for (const viewer of Object.values(fixture.viewers)) {
        if (viewer.sees.private) continue;
        expect(await canSee(viewer.actor, fixture.private.project.id), viewer.name).toBe(false);
      }
    });

    it('shows a private project to nobody who is a project member but not in the team', async () => {
      const team = await createTeam(database.db, { workspaceId: fixture.workspace.id });
      const secret = await createProject(database.db, { teamId: team.id, access: 'private' });
      const { userId } = await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id });
      await database.db.insert(projectMember).values({ projectId: secret.id, userId });
      const actor = { userId, workspaceId: fixture.workspace.id };
      expect(await visibleIds(actor)).toEqual([]);
      await expect(permissions.assertCanSeeProject(database.db, actor, secret.id)).rejects.toThrow(NotFoundException);
    });

    it('shows every project of the workspace to an owner, in every team', async () => {
      const otherTeam = await createTeam(database.db, { workspaceId: fixture.workspace.id });
      const hidden = await createProject(database.db, { teamId: otherTeam.id, access: 'private' });
      const ids = await visibleIds(fixture.viewers.owner.actor);
      const all = await database.db
        .select({ id: project.id })
        .from(project)
        .where(eq(project.workspaceId, fixture.workspace.id));
      expect(ids).toEqual(all.map((row) => row.id).sort());
      expect(ids).toContain(hidden.id);
      expect(await permissions.visibleTeamIds(database.db, fixture.viewers.owner.actor)).toContain(otherTeam.id);
    });

    it('keeps an archived project visible', async () => {
      const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
      expect(await canSee(fixture.viewers.teamMember.actor, archived.id)).toBe(true);
      expect((await permissions.assertCanSeeProject(database.db, fixture.viewers.owner.actor, archived.id)).id).toBe(
        archived.id,
      );
    });

    it('answers not found for a missing project or a malformed id', async () => {
      const { actor } = fixture.viewers.owner;
      for (const id of ['00000000-0000-7000-8000-000000000000', 'not-a-uuid', '']) {
        await expect(permissions.assertCanSeeProject(database.db, actor, id)).rejects.toThrow(NotFoundException);
      }
      await expect(
        permissions.assertMember(database.db, { userId: 'nope', workspaceId: fixture.workspace.id }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('losing access', () => {
    it('takes everything away from a removed member at once, inside the same transaction', async () => {
      const { userId } = await createProjectMember(database.db, { projectId: fixture.private.project.id });
      const actor = { userId, workspaceId: fixture.workspace.id };
      expect(await visibleIds(actor)).toContain(fixture.private.project.id);

      await database.db.transaction(async (tx) => {
        await tx
          .update(workspaceMember)
          .set({ removedAt: new Date() })
          .where(and(eq(workspaceMember.workspaceId, actor.workspaceId), eq(workspaceMember.userId, userId)));
        // The memberships are still there; `removed_at` alone is enough.
        expect(await permissions.visibleProjectIds(tx, actor)).toEqual([]);
        expect(await permissions.visibleTeamIds(tx, actor)).toEqual([]);
        expect(await permissions.findMembership(tx, actor)).toBeNull();
        await expect(permissions.assertCanSeeIssue(tx, actor, fixture.public.issue.id)).rejects.toThrow(
          NotFoundException,
        );
      });
      expect(await visibleIds(actor)).toEqual([]);
    });

    it('takes the projects an owner sees only as an owner away when they are made a member', async () => {
      const { userId } = await createWorkspaceMember(database.db, {
        workspaceId: fixture.workspace.id,
        role: 'owner',
      });
      await createTeamMember(database.db, { teamId: fixture.team.id, userId });
      const actor = { userId, workspaceId: fixture.workspace.id };
      expect(await canSee(actor, fixture.private.project.id)).toBe(true);

      await database.db
        .update(workspaceMember)
        .set({ role: 'member' })
        .where(and(eq(workspaceMember.workspaceId, actor.workspaceId), eq(workspaceMember.userId, userId)));
      expect(await canSee(actor, fixture.private.project.id)).toBe(false);
      expect(await canSee(actor, fixture.public.project.id)).toBe(true);
      await expect(permissions.assertOwner(database.db, actor)).rejects.toThrow(ForbiddenException);
    });

    it('takes a team and its projects away when someone leaves the team', async () => {
      const { userId } = await createTeamMember(database.db, { teamId: fixture.team.id });
      const actor = { userId, workspaceId: fixture.workspace.id };
      expect(await permissions.canSeeTeam(database.db, actor, fixture.team.id)).toBe(true);
      await database.db.delete(teamMember).where(eq(teamMember.userId, userId));
      expect(await permissions.canSeeTeam(database.db, actor, fixture.team.id)).toBe(false);
      expect(await visibleIds(actor)).toEqual([]);
    });

    it('finds the issues whose assignee can no longer see them (D9), with columns on both sides', async () => {
      const { actor } = fixture.viewers.teamMember;
      const stranded = await createIssue(database.db, {
        projectId: fixture.private.project.id,
        assigneeId: actor.userId,
      });
      const rows = await database.db
        .select({ id: issue.id })
        .from(issue)
        .where(
          and(sql`${issue.assigneeId} is not null`, sql`not ${projectVisibleTo(issue.assigneeId, issue.projectId)}`),
        );
      expect(rows.map((row) => row.id)).toContain(stranded.id);
      expect(rows.map((row) => row.id)).not.toContain(fixture.private.issue.id);
      const visibleToAssignee = await database.db
        .select({ id: issue.id })
        .from(issue)
        .where(and(eq(issue.id, stranded.id), issueVisibleTo(issue.assigneeId, issue.id)));
      expect(visibleToAssignee).toEqual([]);
    });

    it('decides an issue by its current project, so a move can hide it', async () => {
      const { actor } = fixture.viewers.teamMember;
      const moved = await createIssue(database.db, { projectId: fixture.public.project.id });
      expect((await permissions.assertCanSeeIssue(database.db, actor, moved.id)).id).toBe(moved.id);
      const number = await takeIssueNumber(database.db, fixture.private.project.id);
      await database.db
        .update(issue)
        .set({ projectId: fixture.private.project.id, number })
        .where(eq(issue.id, moved.id));
      expect(await permissions.canSeeIssue(database.db, actor, moved.id)).toBe(false);
    });
  });

  describe('workspaces', () => {
    it('hides a team and its projects in another workspace, even from an owner of this one', async () => {
      const elsewhere = await createTeam(database.db);
      const { actor } = fixture.viewers.owner;
      expect(await permissions.canSeeTeam(database.db, actor, elsewhere.id)).toBe(false);
      expect(await canSee(actor, elsewhere.defaultProjectId)).toBe(false);
    });

    it('answers only for the workspace the actor acts in, for someone in two workspaces', async () => {
      const { userId } = fixture.viewers.teamMember.actor;
      const otherTeam = await createTeam(database.db);
      await createWorkspaceMember(database.db, { workspaceId: otherTeam.workspaceId, userId });
      await createTeamMember(database.db, { teamId: otherTeam.id, userId });
      const otherWorkspaceId = otherTeam.workspaceId;
      const { defaultProjectId } = otherTeam;

      expect(await canSee({ userId, workspaceId: otherWorkspaceId }, defaultProjectId)).toBe(true);
      expect(await canSee(fixture.viewers.teamMember.actor, defaultProjectId)).toBe(false);
      expect(await canSee({ userId, workspaceId: otherWorkspaceId }, fixture.public.project.id)).toBe(false);
    });
  });

  describe('roles', () => {
    it('lets an owner through, forbids a member and hides the workspace from everyone else', async () => {
      const { owner, teamMember, nonMember, removedMember, outsider } = fixture.viewers;
      expect((await permissions.assertOwner(database.db, owner.actor)).role).toBe('owner');
      for (const viewer of [teamMember, nonMember]) {
        await expect(permissions.assertOwner(database.db, viewer.actor)).rejects.toThrow(ForbiddenException);
        expect((await permissions.assertMember(database.db, viewer.actor)).role).toBe('member');
      }
      for (const viewer of [removedMember, outsider]) {
        await expect(permissions.assertOwner(database.db, viewer.actor)).rejects.toThrow(NotFoundException);
        await expect(permissions.assertMember(database.db, viewer.actor)).rejects.toThrow(NotFoundException);
      }
    });

    it('checks an assignee like any actor', async () => {
      const outsiderAsAssignee = { userId: (await createUser(database.db)).id, workspaceId: fixture.workspace.id };
      expect(await canSee(outsiderAsAssignee, fixture.public.project.id)).toBe(false);
    });
  });

  describe('leaks', () => {
    it('finds an issue only for the people who can see it', async () => {
      await expectNoLeak(
        fixture,
        (viewer) => permissions.assertCanSeeIssue(database.db, viewer.actor, fixture.private.issue.id),
        { targets: ['private'] },
      );
      await expectNoLeak(
        fixture,
        (viewer) => permissions.assertCanSeeProject(database.db, viewer.actor, fixture.public.project.id),
        { targets: ['public'] },
      );
    });

    it('lists only visible projects and issues', async () => {
      await expectNoLeak(fixture, async (viewer) => {
        const ids = await permissions.visibleProjectIds(database.db, viewer.actor);
        return database.db.select().from(project).where(inArray(project.id, ids));
      });
      await expectNoLeak(fixture, (viewer) =>
        database.db
          .select({ issue })
          .from(issue)
          .innerJoin(project, eq(project.id, issue.projectId))
          .where(
            and(
              eq(project.workspaceId, viewer.actor.workspaceId),
              projectVisibleTo(viewer.actor.userId, issue.projectId),
            ),
          ),
      );
    });

    it('lists comments through their issue', async () => {
      await expectNoLeak(fixture, (viewer) =>
        database.db.select().from(comment).where(issueVisibleTo(viewer.actor.userId, comment.issueId)),
      );
    });

    it('catches a read that leaks, or answers forbidden or another HTTP error, or shows nothing to anyone', async () => {
      const leaky = () => Promise.resolve([fixture.private.issue]);
      await expect(expectNoLeak(fixture, leaky, { targets: ['private'] })).rejects.toThrow(/must not see/);
      const forbidden = () => Promise.reject(new ForbiddenException());
      await expect(expectNoLeak(fixture, forbidden)).rejects.toThrow(/other than "not found"/);
      const empty = () => Promise.resolve([]);
      await expect(expectNoLeak(fixture, empty)).rejects.toThrow(/doesn't show it/);
      // An HTTP answer is checked like a thrown error: only a 404 `not_found` passes, never a 403, 400 or 500.
      const errorBody = (code: string) => ({ code, message: 'No', requestId: 'r' });
      const forbiddenResponse = () => Promise.resolve({ status: 403, body: errorBody('forbidden') });
      await expect(expectNoLeak(fixture, forbiddenResponse, { targets: [] })).rejects.toThrow(/HTTP error other than/);
      const serverError = () => Promise.resolve({ status: 500, body: errorBody('internal_error') });
      await expect(expectNoLeak(fixture, serverError, { targets: [] })).rejects.toThrow(/HTTP error other than/);
      const forbiddenBody = () => Promise.resolve(errorBody('forbidden'));
      await expect(expectNoLeak(fixture, forbiddenBody, { targets: [] })).rejects.toThrow(/HTTP error other than/);
      const notFoundResponse = () => Promise.resolve({ status: 404, body: errorBody('not_found') });
      await expect(expectNoLeak(fixture, notFoundResponse, { targets: ['private'] })).rejects.toThrow(/read failed/);
      const leakyResponse = () => Promise.resolve({ status: 200, body: [fixture.private.issue] });
      await expect(expectNoLeak(fixture, leakyResponse, { targets: ['private'] })).rejects.toThrow(/must not see/);
      expect(isNotFound({ status: 404 })).toBe(true);
      expect(isNotFound({ code: 'not_found' })).toBe(true);
      expect(isNotFound(new ForbiddenException())).toBe(false);
    });
  });

  describe('sync scopes', () => {
    it('passes a change only when every set scope column is visible', async () => {
      const { teamMember } = fixture.viewers;
      const p = fixture.public.project.id;
      const q = fixture.private.project.id;
      const t = fixture.team.id;
      const u = teamMember.actor.userId;
      const other = fixture.viewers.owner.actor.userId;
      // name, project_id, ref_project_id, team_id, user_id
      const changes: [string, string | null, string | null, string | null, string | null][] = [
        ['workspace', null, null, null, null],
        ['public project', p, null, null, null],
        ['private project', q, null, null, null],
        ['reference to the private project', p, q, null, null],
        ['reference to the public project', p, p, null, null],
        ['team', null, null, t, null],
        ['own marker', p, null, null, u],
        ["someone else's marker", p, null, null, other],
      ];
      const values = sql.join(
        changes.map(
          (row) =>
            sql`(${sql.join(
              row.map((value) => sql`${value}`),
              sql`, `,
            )})`,
        ),
        sql`, `,
      );
      const c = (column: string) => sql`c.${sql.identifier(column)}`;
      const passed = await database.db.execute<{ name: string }>(sql`
        select c.name from (values ${values}) as c(name, project_id, ref_project_id, team_id, user_id)
        where ${scopeVisibleTo(u, {
          projectId: sql`${c('project_id')}::uuid`,
          refProjectId: sql`${c('ref_project_id')}::uuid`,
          teamId: sql`${c('team_id')}::uuid`,
          userId: sql`${c('user_id')}::uuid`,
        })}
        order by c.name`);
      expect(passed.rows.map((row) => row.name)).toEqual(
        ['own marker', 'public project', 'reference to the public project', 'team', 'workspace'].sort(),
      );
    });
  });
});
