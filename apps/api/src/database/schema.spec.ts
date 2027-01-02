import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { CHECK, expectViolation, FOREIGN_KEY, NOT_NULL, RESTRICT, UNIQUE } from '../test/violations.js';
import { project, projectMember, team, teamMember, user, workspace, workspaceMember } from './schema.js';

describe.runIf(hasTestDatabase)('schema: people and structure', () => {
  const database = setupTestDatabase();

  describe('user and workspace', () => {
    it('refuses a second account with the same email', async () => {
      const { email } = await createUser(database.db);
      await expectViolation(createUser(database.db, { email }), UNIQUE, 'user_email_unique');
    });

    it('allows a person without a name', async () => {
      expect((await createUser(database.db, { name: null })).name).toBeNull();
    });

    it('checks the length of every name after trimming', async () => {
      const longest = 'a'.repeat(80);
      await createUser(database.db, { name: ` ${longest} ` });
      for (const name of ['', '  \t\n ', `${longest}a`]) {
        await expectViolation(createUser(database.db, { name }), CHECK, 'user_name_check');
        await expectViolation(createWorkspace(database.db, { name }), CHECK, 'workspace_name_check');
        await expectViolation(createTeam(database.db, { name }), CHECK, 'team_name_check');
        await expectViolation(createProject(database.db, { name }), CHECK, 'project_name_check');
      }
    });

    it('keeps slugs unique and URL-safe', async () => {
      await createWorkspace(database.db, { slug: 'acme' });
      await expectViolation(createWorkspace(database.db, { slug: 'acme' }), UNIQUE, 'workspace_slug_unique');
      for (const slug of ['a', '7', 'a'.repeat(40)])
        expect((await createWorkspace(database.db, { slug })).slug).toBe(slug);
      for (const slug of ['', '-', '-acme', 'Acme', 'a_b', 'a'.repeat(41)]) {
        await expectViolation(createWorkspace(database.db, { slug }), CHECK, 'workspace_slug_check');
      }
    });
  });

  describe('workspace_member', () => {
    it('has one row per person and workspace, also for a former member', async () => {
      const { workspaceId, userId } = await createWorkspaceMember(database.db, { removedAt: new Date() });
      await expectViolation(
        createWorkspaceMember(database.db, { workspaceId, userId }),
        UNIQUE,
        'workspace_member_workspace_id_user_id_unique',
      );
    });

    it('knows only the owner, admin, member and guest roles', async () => {
      for (const role of ['owner', 'admin', 'member', 'guest'] as const) {
        await createWorkspaceMember(database.db, { role });
      }
      await expectViolation(
        createWorkspaceMember(database.db, { role: 'superuser' as 'owner' }),
        CHECK,
        'workspace_member_role_check',
      );
    });

    it('moves updated_at on every update, and leaves created_at', async () => {
      const longAgo = new Date('2020-01-01T00:00:00Z');
      const member = await createWorkspaceMember(database.db, { createdAt: longAgo, updatedAt: longAgo });
      const [updated] = await database.db
        .update(workspaceMember)
        .set({ role: 'owner' })
        .where(eq(workspaceMember.id, member.id))
        .returning();
      expect(updated?.createdAt).toEqual(longAgo);
      expect(updated?.updatedAt.getTime()).toBeGreaterThan(longAgo.getTime());
    });
  });

  describe('project team', () => {
    it('is in the same workspace as the project', async () => {
      const { id: teamId } = await createTeam(database.db);
      const { id: otherWorkspaceId } = await createWorkspace(database.db);
      await expectViolation(
        createProject(database.db, { teamId, workspaceId: otherWorkspaceId }),
        FOREIGN_KEY,
        'project_team_fk',
      );
    });

    it('keeps a team with projects in its workspace', async () => {
      const { id: teamId } = await createTeam(database.db);
      const { id: otherWorkspaceId } = await createWorkspace(database.db);
      await expectViolation(
        database.db.update(team).set({ workspaceId: otherWorkspaceId }).where(eq(team.id, teamId)),
        FOREIGN_KEY,
        'project_team_fk',
      );
    });
  });

  describe('project prefix', () => {
    it('is unique in a workspace, across its teams (D4)', async () => {
      const { id: workspaceId } = await createWorkspace(database.db);
      await createProject(database.db, { workspaceId, prefix: 'WEB' });
      await expectViolation(
        createProject(database.db, { workspaceId, prefix: 'WEB' }),
        UNIQUE,
        'project_workspace_id_prefix_unique',
      );
    });

    it('can be used again in another workspace', async () => {
      await createProject(database.db, { prefix: 'API' });
      expect((await createProject(database.db, { prefix: 'API' })).prefix).toBe('API');
    });

    it('is 2 to 5 uppercase letters', async () => {
      for (const prefix of ['A', 'ABCDEF', 'web', 'WE1', 'W B']) {
        await expectViolation(createProject(database.db, { prefix }), CHECK, 'project_prefix_check');
      }
    });

    it('never changes (D15), while the name can', async () => {
      const { id } = await createProject(database.db, { prefix: 'FIX' });
      const where = eq(project.id, id);
      await expectViolation(
        database.db.update(project).set({ prefix: 'NEW' }).where(where),
        CHECK,
        'project_prefix_immutable',
      );
      const [renamed] = await database.db
        .update(project)
        .set({ name: 'Renamed', prefix: 'FIX' })
        .where(where)
        .returning();
      expect(renamed).toMatchObject({ name: 'Renamed', prefix: 'FIX' });
    });
  });

  describe('project', () => {
    it('is public or private', async () => {
      await createProject(database.db, { access: 'private' });
      await expectViolation(
        createProject(database.db, { access: 'secret' as 'private' }),
        CHECK,
        'project_access_check',
      );
    });

    it('starts its issue counter at 1 and is not archived', async () => {
      const row = await createProject(database.db);
      expect(row.nextIssueNumber).toBe(1);
      expect(row.archivedAt).toBeNull();
    });
  });

  describe('Triage project', () => {
    it('is created with its team in one transaction, public, in the same team and workspace', async () => {
      const row = await createTeam(database.db);
      const [triage] = await database.db.select().from(project).where(eq(project.id, row.defaultProjectId));
      expect(triage).toMatchObject({
        name: 'Triage',
        access: 'public',
        teamId: row.id,
        workspaceId: row.workspaceId,
        archivedAt: null,
      });
    });

    it('is required: a team has a default project', async () => {
      const { id: workspaceId } = await createWorkspace(database.db);
      await expectViolation(
        database.db.execute(sql`insert into team (workspace_id, name) values (${workspaceId}, 'No Triage')`),
        NOT_NULL,
      );
    });

    it('must exist when the transaction commits', async () => {
      const { id: workspaceId } = await createWorkspace(database.db);
      await expectViolation(
        database.db.insert(team).values({ workspaceId, name: 'Alone', defaultProjectId: sql`uuidv7()` }),
        FOREIGN_KEY,
        'team_default_project_fk',
      );
      expect(await database.db.select().from(team).where(eq(team.workspaceId, workspaceId))).toEqual([]);
    });

    it('must belong to this team, not to another one', async () => {
      const first = await createTeam(database.db);
      const other = await createProject(database.db, { teamId: first.id });
      const second = await createTeam(database.db, { workspaceId: first.workspaceId });
      await expectViolation(
        database.db.update(team).set({ defaultProjectId: other.id }).where(eq(team.id, second.id)),
        FOREIGN_KEY,
        'team_default_project_fk',
      );
    });

    it('is one per team', async () => {
      const first = await createTeam(database.db);
      await expectViolation(
        database.db.insert(team).values({
          workspaceId: first.workspaceId,
          name: 'Copycat',
          defaultProjectId: first.defaultProjectId,
        }),
        UNIQUE,
        'team_default_project_id_unique',
      );
    });

    it('cannot be made private or archived (D21), while another project can', async () => {
      const row = await createTeam(database.db);
      const triage = eq(project.id, row.defaultProjectId);
      for (const change of [{ access: 'private' }, { archivedAt: new Date() }] as const) {
        await expectViolation(database.db.update(project).set(change).where(triage), CHECK, 'triage_project_open');
      }
      const other = await createProject(database.db, { teamId: row.id });
      await database.db
        .update(project)
        .set({ access: 'private', archivedAt: new Date() })
        .where(eq(project.id, other.id));
    });

    it('cannot start private or archived, nor become one that is', async () => {
      const { id: workspaceId } = await createWorkspace(database.db);
      const privateTriage = database.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(team)
          .values({ workspaceId, name: 'Hidden', defaultProjectId: sql`uuidv7()` })
          .returning();
        if (!row) throw new Error('no team');
        await createProject(tx, { id: row.defaultProjectId, teamId: row.id, access: 'private' });
      });
      await expectViolation(privateTriage, CHECK, 'triage_project_open');

      const row = await createTeam(database.db, { workspaceId });
      const archived = await createProject(database.db, { teamId: row.id, archivedAt: new Date() });
      await expectViolation(
        database.db.update(team).set({ defaultProjectId: archived.id }).where(eq(team.id, row.id)),
        CHECK,
        'triage_project_open',
      );
    });

    it('cannot be deleted', async () => {
      const row = await createTeam(database.db);
      await expectViolation(
        database.db.delete(project).where(eq(project.id, row.defaultProjectId)),
        RESTRICT,
        'team_default_project_fk',
      );
    });
  });

  describe('memberships', () => {
    it('are unique per person and team or project', async () => {
      const inTeam = await createTeamMember(database.db);
      await expectViolation(
        createTeamMember(database.db, { teamId: inTeam.teamId, userId: inTeam.userId }),
        UNIQUE,
        'team_member_team_id_user_id_unique',
      );
      const inProject = await createProjectMember(database.db);
      await expectViolation(
        createProjectMember(database.db, { projectId: inProject.projectId, userId: inProject.userId }),
        UNIQUE,
        'project_member_project_id_user_id_unique',
      );
    });

    it('go with their project (cascade)', async () => {
      const gone = await createProjectMember(database.db);
      const kept = await createProjectMember(database.db);
      await database.db.delete(project).where(eq(project.id, gone.projectId));
      const left = await database.db.select({ id: projectMember.id }).from(projectMember);
      expect(left).toContainEqual({ id: kept.id });
      expect(left).not.toContainEqual({ id: gone.id });
    });

    it('go with their team (cascade)', async () => {
      const gone = await createTeamMember(database.db);
      const kept = await createTeamMember(database.db);
      // A team and its projects only point at each other, so they are deleted in one statement.
      await database.db.execute(sql`
        with projects as (delete from project where team_id = ${gone.teamId})
        delete from team where id = ${gone.teamId}`);
      const left = await database.db.select({ id: teamMember.id }).from(teamMember);
      expect(left).toContainEqual({ id: kept.id });
      expect(left).not.toContainEqual({ id: gone.id });
    });

    it('keep their person from being deleted', async () => {
      const inWorkspace = await createWorkspaceMember(database.db);
      const { id: teamId } = await createTeam(database.db);
      const inTeam = await createTeamMember(database.db, { teamId, userId: (await createUser(database.db)).id });
      const { id: projectId } = await createProject(database.db, { access: 'private' });
      const inProject = await createProjectMember(database.db, {
        projectId,
        userId: (await createUser(database.db)).id,
      });
      for (const [userId, constraint] of [
        [inWorkspace.userId, 'workspace_member_user_id_user_id_fk'],
        [inTeam.userId, 'team_member_user_id_user_id_fk'],
        [inProject.userId, 'project_member_user_id_user_id_fk'],
      ] as const) {
        await expectViolation(database.db.delete(user).where(eq(user.id, userId)), RESTRICT, constraint);
      }
    });

    it('keep their workspace from being deleted', async () => {
      const { workspaceId } = await createWorkspaceMember(database.db);
      await expectViolation(
        database.db.delete(workspace).where(eq(workspace.id, workspaceId)),
        RESTRICT,
        'workspace_member_workspace_id_workspace_id_fk',
      );
    });
  });

  describe('catalog', () => {
    it('restricts every delete except the memberships, issue labels, saved views, mutation results, sessions, API tokens, the deliveries of a webhook, the search texts, the pictures, the files of an issue or a document, the comments and history of a document, its parent, the GitHub and Sentry integrations, push subscriptions and devices and the invitation of a sign-in request, and defers only the Triage key', async () => {
      const { rows } = await database.db.execute<{ name: string; onDelete: string; deferred: boolean }>(sql`
        select conname as name, confdeltype as "onDelete", condeferred as deferred
        from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace order by conname`);
      const key = (name: string, onDelete: 'a' | 'r' | 'c' | 'n', deferred = false) => ({ name, onDelete, deferred });
      expect(rows).toEqual([
        key('activity_event_actor_id_user_id_fk', 'r'),
        key('activity_event_issue_id_issue_id_fk', 'r'),
        key('activity_event_ref_activity_event_id_activity_event_id_fk', 'r'),
        key('activity_event_ref_project_id_project_id_fk', 'r'),
        key('api_token_user_id_user_id_fk', 'c'),
        key('api_token_workspace_id_workspace_id_fk', 'c'),
        key('assignment_marker_issue_id_issue_id_fk', 'r'),
        key('assignment_marker_user_id_user_id_fk', 'r'),
        key('attachment_document_id_document_id_fk', 'c'),
        key('attachment_issue_id_issue_id_fk', 'c'),
        key('attachment_uploader_id_user_id_fk', 'r'),
        key('attachment_workspace_id_workspace_id_fk', 'r'),
        key('change_workspace_id_workspace_id_fk', 'r'),
        key('client_mutation_result_user_id_user_id_fk', 'c'),
        key('comment_author_id_user_id_fk', 'r'),
        key('comment_issue_id_issue_id_fk', 'r'),
        key('comment_resolved_by_user_id_fk', 'r'),
        key('comment_search_comment_id_comment_id_fk', 'c'),
        key('cycle_team_fk', 'r'),
        key('cycle_workspace_id_workspace_id_fk', 'r'),
        key('dashboard_shared_with_team_id_team_id_fk', 'r'),
        key('dashboard_user_id_user_id_fk', 'c'),
        key('dashboard_workspace_id_workspace_id_fk', 'r'),
        key('document_comment_author_id_user_id_fk', 'r'),
        key('document_comment_document_id_document_id_fk', 'c'),
        key('document_comment_resolved_by_user_id_fk', 'r'),
        key('document_comment_workspace_id_workspace_id_fk', 'r'),
        key('document_creator_id_user_id_fk', 'r'),
        key('document_deleted_by_user_id_fk', 'r'),
        key('document_parent_id_document_id_fk', 'n'),
        key('document_project_id_project_id_fk', 'r'),
        key('document_team_id_team_id_fk', 'r'),
        key('document_template_created_by_user_id_fk', 'r'),
        key('document_template_team_id_team_id_fk', 'r'),
        key('document_template_workspace_id_workspace_id_fk', 'r'),
        key('document_updated_by_user_id_fk', 'r'),
        key('document_version_author_id_user_id_fk', 'r'),
        key('document_version_document_id_document_id_fk', 'c'),
        key('document_workspace_id_workspace_id_fk', 'r'),
        key('due_notice_issue_id_issue_id_fk', 'r'),
        key('due_notice_user_id_user_id_fk', 'r'),
        key('favorite_user_id_user_id_fk', 'r'),
        key('favorite_workspace_id_workspace_id_fk', 'r'),
        key('git_settings_workspace_id_workspace_id_fk', 'c'),
        key('github_account_user_id_user_id_fk', 'c'),
        key('github_account_workspace_id_workspace_id_fk', 'c'),
        key('github_app_created_by_user_id_fk', 'r'),
        key('github_app_workspace_id_workspace_id_fk', 'c'),
        key('github_integration_created_by_user_id_fk', 'r'),
        key('github_integration_workspace_id_workspace_id_fk', 'c'),
        key('github_linkback_app_id_github_app_id_fk', 'c'),
        key('github_linkback_workspace_id_workspace_id_fk', 'c'),
        key('github_pull_request_workspace_id_workspace_id_fk', 'c'),
        key('github_state_user_id_user_id_fk', 'c'),
        key('github_state_workspace_id_workspace_id_fk', 'c'),
        key('github_sync_app_id_github_app_id_fk', 'c'),
        key('github_sync_project_id_project_id_fk', 'c'),
        key('github_sync_workspace_id_workspace_id_fk', 'c'),
        key('github_synced_comment_synced_issue_id_github_synced_issue_id_fk', 'c'),
        key('github_synced_issue_issue_id_issue_id_fk', 'n'),
        key('github_synced_issue_sync_id_github_sync_id_fk', 'c'),
        key('group_collapse_user_id_user_id_fk', 'r'),
        key('group_collapse_workspace_id_workspace_id_fk', 'r'),
        key('initiative_creator_id_user_id_fk', 'r'),
        key('initiative_owner_id_user_id_fk', 'r'),
        key('initiative_parent_fk', 'a'),
        key('initiative_project_initiative_fk', 'r'),
        key('initiative_project_project_id_project_id_fk', 'r'),
        key('initiative_project_workspace_id_workspace_id_fk', 'r'),
        key('initiative_update_author_id_user_id_fk', 'r'),
        key('initiative_update_initiative_fk', 'r'),
        key('initiative_update_workspace_id_workspace_id_fk', 'r'),
        key('initiative_workspace_id_workspace_id_fk', 'r'),
        key('invitation_accepted_by_id_user_id_fk', 'r'),
        key('invitation_invited_by_id_user_id_fk', 'r'),
        key('invitation_project_fk', 'r'),
        key('invitation_team_fk', 'r'),
        key('invitation_workspace_id_workspace_id_fk', 'r'),
        key('issue_alias_issue_id_issue_id_fk', 'r'),
        key('issue_alias_project_id_project_id_fk', 'r'),
        key('issue_assignee_id_user_id_fk', 'r'),
        key('issue_creator_id_user_id_fk', 'r'),
        key('issue_cycle_id_cycle_id_fk', 'r'),
        key('issue_deleted_by_user_id_fk', 'r'),
        key('issue_git_link_issue_id_issue_id_fk', 'c'),
        key('issue_git_link_workspace_id_workspace_id_fk', 'c'),
        key('issue_github_issue_id_issue_id_fk', 'c'),
        key('issue_github_workspace_id_workspace_id_fk', 'c'),
        key('issue_import_created_by_user_id_fk', 'c'),
        key('issue_import_link_issue_id_issue_id_fk', 'c'),
        key('issue_import_link_workspace_id_workspace_id_fk', 'c'),
        key('issue_import_project_id_project_id_fk', 'n'),
        key('issue_import_workspace_id_workspace_id_fk', 'c'),
        key('issue_label_issue_id_issue_id_fk', 'c'),
        key('issue_label_label_id_label_id_fk', 'c'),
        key('issue_milestone_fk', 'r'),
        key('issue_parent_fk', 'r'),
        key('issue_project_id_project_id_fk', 'r'),
        key('issue_relation_created_by_user_id_fk', 'r'),
        key('issue_relation_issue_id_issue_id_fk', 'r'),
        key('issue_relation_related_issue_id_issue_id_fk', 'r'),
        key('issue_relation_workspace_id_workspace_id_fk', 'r'),
        key('issue_reminder_issue_id_issue_id_fk', 'r'),
        key('issue_reminder_user_id_user_id_fk', 'r'),
        key('issue_reminder_workspace_id_workspace_id_fk', 'r'),
        key('issue_search_issue_id_issue_id_fk', 'c'),
        key('issue_status_id_team_status_id_fk', 'r'),
        key('issue_subscription_issue_id_issue_id_fk', 'r'),
        key('issue_subscription_user_id_user_id_fk', 'r'),
        key('issue_template_assignee_id_user_id_fk', 'r'),
        key('issue_template_created_by_user_id_fk', 'r'),
        key('issue_template_project_id_project_id_fk', 'r'),
        key('issue_template_repeat_by_user_id_fk', 'r'),
        key('issue_template_status_id_team_status_id_fk', 'n'),
        key('issue_template_team_id_team_id_fk', 'r'),
        key('issue_template_workspace_id_workspace_id_fk', 'r'),
        key('label_parent_id_label_id_fk', 'n'),
        key('label_workspace_id_workspace_id_fk', 'r'),
        key('milestone_project_id_project_id_fk', 'r'),
        key('milestone_workspace_id_workspace_id_fk', 'r'),
        key('notification_actor_id_user_id_fk', 'r'),
        key('notification_issue_id_issue_id_fk', 'r'),
        key('notification_preference_user_id_user_id_fk', 'r'),
        key('notification_preference_workspace_id_workspace_id_fk', 'r'),
        key('notification_user_id_user_id_fk', 'r'),
        key('notification_workspace_id_workspace_id_fk', 'r'),
        key('page_notification_actor_id_user_id_fk', 'r'),
        key('page_notification_document_id_document_id_fk', 'r'),
        key('page_notification_initiative_id_initiative_id_fk', 'r'),
        key('page_notification_user_id_user_id_fk', 'r'),
        key('page_notification_workspace_id_workspace_id_fk', 'r'),
        key('page_subscription_document_id_document_id_fk', 'r'),
        key('page_subscription_initiative_id_initiative_id_fk', 'r'),
        key('page_subscription_user_id_user_id_fk', 'r'),
        key('page_subscription_workspace_id_workspace_id_fk', 'r'),
        key('project_lead_id_user_id_fk', 'r'),
        key('project_member_project_id_project_id_fk', 'c'),
        key('project_member_user_id_user_id_fk', 'r'),
        key('project_team_fk', 'r'),
        key('project_update_author_id_user_id_fk', 'r'),
        key('project_update_comment_author_id_user_id_fk', 'r'),
        key('project_update_comment_project_id_project_id_fk', 'r'),
        key('project_update_comment_project_update_id_project_update_id_fk', 'r'),
        key('project_update_comment_workspace_id_workspace_id_fk', 'r'),
        key('project_update_project_id_project_id_fk', 'r'),
        key('project_update_reaction_comment_id_project_update_comment_id_fk', 'r'),
        key('project_update_reaction_project_id_project_id_fk', 'r'),
        key('project_update_reaction_project_update_id_project_update_id_fk', 'r'),
        key('project_update_reaction_user_id_user_id_fk', 'r'),
        key('project_update_reaction_workspace_id_workspace_id_fk', 'r'),
        key('project_update_workspace_id_workspace_id_fk', 'r'),
        key('project_workspace_id_workspace_id_fk', 'r'),
        key('push_device_api_token_id_api_token_id_fk', 'c'),
        key('push_device_user_id_user_id_fk', 'c'),
        key('push_subscription_session_id_session_id_fk', 'c'),
        key('push_subscription_user_id_user_id_fk', 'c'),
        key('reaction_comment_id_comment_id_fk', 'r'),
        key('reaction_issue_id_issue_id_fk', 'r'),
        key('reaction_user_id_user_id_fk', 'r'),
        key('saved_view_project_id_project_id_fk', 'r'),
        key('saved_view_shared_with_team_id_team_id_fk', 'r'),
        key('saved_view_team_id_team_id_fk', 'r'),
        key('saved_view_user_id_user_id_fk', 'c'),
        key('saved_view_workspace_id_workspace_id_fk', 'r'),
        key('sentry_integration_created_by_user_id_fk', 'r'),
        key('sentry_integration_project_id_project_id_fk', 'c'),
        key('sentry_integration_workspace_id_workspace_id_fk', 'c'),
        key('sentry_issue_link_issue_id_issue_id_fk', 'c'),
        key('sentry_issue_link_workspace_id_workspace_id_fk', 'c'),
        key('session_user_id_user_id_fk', 'c'),
        key('sign_in_request_invitation_id_invitation_id_fk', 'n'),
        key('team_cycle_settings_by_user_id_fk', 'r'),
        key('team_default_project_fk', 'r', true),
        key('team_git_automation_team_id_team_id_fk', 'c'),
        key('team_lifecycle_settings_by_user_id_fk', 'r'),
        key('team_member_team_id_team_id_fk', 'c'),
        key('team_member_user_id_user_id_fk', 'r'),
        key('team_parent_fk', 'r'),
        key('team_status_team_fk', 'c'),
        key('team_status_workspace_id_workspace_id_fk', 'r'),
        key('team_workspace_id_workspace_id_fk', 'r'),
        key('user_avatar_id_picture_id_fk', 'n'),
        key('webhook_created_by_user_id_fk', 'r'),
        key('webhook_delivery_webhook_id_webhook_id_fk', 'c'),
        key('webhook_secret_set_by_user_id_fk', 'r'),
        key('webhook_team_fk', 'r'),
        key('webhook_url_set_by_user_id_fk', 'r'),
        key('webhook_workspace_id_workspace_id_fk', 'r'),
        key('workspace_counter_workspace_id_workspace_id_fk', 'r'),
        key('workspace_logo_id_picture_id_fk', 'n'),
        key('workspace_member_user_id_user_id_fk', 'r'),
        key('workspace_member_workspace_id_workspace_id_fk', 'r'),
      ]);
    });

    it('has the indexes of the data model', async () => {
      const { rows } = await database.db.execute<{ definition: string }>(sql`
        select indexdef as definition from pg_indexes
        where schemaname = 'public' and indexname like '%\_idx' order by indexname`);
      expect(rows.map((row) => row.definition.replace(/^.* ON public\./, ''))).toEqual([
        'activity_event USING btree (comment_id) WHERE (comment_id IS NOT NULL)',
        "activity_event USING btree (((data ->> 'from'::text))) WHERE (kind = ANY (ARRAY['cycle_changed'::text, 'cycle_rollover'::text]))",
        "activity_event USING btree (((data ->> 'to'::text))) WHERE (kind = ANY (ARRAY['cycle_changed'::text, 'cycle_rollover'::text]))",
        'activity_event USING btree (issue_id, created_at)',
        'activity_event_ref USING btree (project_id)',
        'api_token USING btree (expires_at)',
        'api_token USING btree (user_id)',
        'api_token USING btree (workspace_id)',
        'assignment_marker USING btree (user_id) WHERE (assignment_seen_at IS NULL)',
        'attachment USING btree (blob_id) WHERE (blob_id IS NOT NULL)',
        'attachment USING btree (document_id) WHERE (document_id IS NOT NULL)',
        'attachment USING btree (issue_id)',
        'attachment USING btree (created_at) WHERE ((issue_id IS NULL) AND (document_id IS NULL))',
        'attachment USING btree (created_at) WHERE (linked_at IS NULL)',
        'attachment USING btree (workspace_id)',
        'change USING btree (workspace_id, entity, entity_id, seq)',
        'client_mutation_result USING btree (client_id, user_id)',
        'client_mutation_result USING btree (created_at)',
        'comment USING btree (issue_id, created_at)',
        'comment_search USING gin (thrustq_trigram_keys(workspace_id, body))',
        'comment_search USING btree (issue_id)',
        'cycle USING btree (team_id, starts_on)',
        'cycle USING btree (workspace_id)',
        'dashboard USING btree (shared_with_team_id) WHERE (shared_with_team_id IS NOT NULL)',
        'dashboard USING btree (user_id)',
        'dashboard USING btree (workspace_id)',
        'document_comment USING btree (document_id)',
        'document_comment USING btree (workspace_id)',
        'document USING btree (deleted_at) WHERE (deleted_at IS NOT NULL)',
        'document USING btree (deleted_root_id) WHERE (deleted_root_id IS NOT NULL)',
        'document USING btree (parent_id) WHERE (parent_id IS NOT NULL)',
        'document USING btree (project_id) WHERE (project_id IS NOT NULL)',
        'document USING btree (team_id) WHERE (team_id IS NOT NULL)',
        'document_template USING btree (team_id) WHERE (team_id IS NOT NULL)',
        'document_template USING btree (workspace_id)',
        'document_version USING btree (document_id, created_at, id)',
        'document USING btree (workspace_id)',
        'due_notice USING btree (created_at)',
        'github_linkback USING btree (dirty_at) WHERE (dirty_at IS NOT NULL)',
        'github_state USING btree (expires_at)',
        'github_sync USING btree (project_id)',
        'github_synced_issue USING btree (dirty_at) WHERE (dirty_at IS NOT NULL)',
        'initiative USING btree (parent_id) WHERE (parent_id IS NOT NULL)',
        'initiative_project USING btree (project_id)',
        'initiative_project USING btree (workspace_id)',
        'initiative_update USING btree (initiative_id)',
        'initiative_update USING btree (workspace_id)',
        'initiative USING btree (workspace_id)',
        'invitation USING btree (expires_at)',
        'invitation USING btree (workspace_id) WHERE ((accepted_at IS NULL) AND (revoked_at IS NULL))',
        'issue_alias USING btree (issue_id)',
        'issue USING btree (assignee_id) WHERE (assignee_id IS NOT NULL)',
        'issue USING btree (created_at, id)',
        'issue USING btree (cycle_id) WHERE (cycle_id IS NOT NULL)',
        'issue USING btree (deleted_at, id) WHERE (deleted_at IS NOT NULL)',
        'issue USING btree (detached_parent_id) WHERE (detached_parent_id IS NOT NULL)',
        "issue USING btree (COALESCE(due_date, '-infinity'::date), id)",
        "issue USING btree (COALESCE(due_date, 'infinity'::date), id)",
        'issue_git_link USING btree (workspace_id, repository, number)',
        'issue_label USING btree (label_id)',
        'issue USING btree (milestone_id) WHERE (milestone_id IS NOT NULL)',
        'issue USING btree (parent_id) WHERE (parent_id IS NOT NULL)',
        "issue USING btree (array_position(ARRAY['urgent'::text, 'high'::text, 'medium'::text, 'low'::text, 'none'::text], priority), id)",
        'issue USING btree (project_id, status)',
        'issue_relation USING btree (related_issue_id)',
        'issue_relation USING btree (workspace_id)',
        'issue_reminder USING btree (issue_id)',
        'issue_reminder USING btree (remind_at)',
        'issue_search USING gin (thrustq_trigram_keys(workspace_id, description))',
        'issue_search USING gin (thrustq_trigram_keys(workspace_id, title))',
        'issue USING btree (sla_breaches_at) WHERE ((sla_completed_at IS NULL) AND (sla_breach_noticed_for IS DISTINCT FROM sla_breaches_at))',
        'issue USING btree (snoozed_until) WHERE (snoozed_by IS NOT NULL)',
        'issue USING btree (status_id) WHERE (status_id IS NOT NULL)',
        'issue_subscription USING btree (issue_id)',
        'issue_template USING btree (repeat_next) WHERE (repeat_next IS NOT NULL)',
        'issue_template USING btree (workspace_id)',
        'issue USING btree (updated_at, id)',
        'label USING btree (parent_id) WHERE (parent_id IS NOT NULL)',
        'milestone USING btree (project_id)',
        'milestone USING btree (workspace_id)',
        'notification USING btree (created_at)',
        'notification USING btree (user_id, workspace_id, ((read_at IS NULL)), created_at, id)',
        'notification USING btree (issue_id)',
        'notification USING btree (user_id, created_at)',
        'notification USING btree (user_id, emailed_at) WHERE (emailed_at IS NOT NULL)',
        'page_notification USING btree (created_at)',
        'page_notification USING btree (document_id) WHERE (document_id IS NOT NULL)',
        'page_notification USING btree (initiative_id) WHERE (initiative_id IS NOT NULL)',
        'page_notification USING btree (user_id, emailed_at) WHERE (emailed_at IS NOT NULL)',
        'page_notification USING btree (user_id, workspace_id, created_at)',
        'page_subscription USING btree (document_id) WHERE (document_id IS NOT NULL)',
        'page_subscription USING btree (initiative_id) WHERE (initiative_id IS NOT NULL)',
        'project_member USING btree (user_id)',
        'project USING btree (team_id)',
        'project_update_comment USING btree (project_id)',
        'project_update_comment USING btree (project_update_id)',
        'project_update_comment USING btree (workspace_id)',
        'project_update USING btree (project_id)',
        'project_update_reaction USING btree (project_id)',
        'project_update_reaction USING btree (project_update_id)',
        'project_update_reaction USING btree (workspace_id)',
        'project_update USING btree (workspace_id)',
        'push_device USING btree (api_token_id)',
        'push_device USING btree (user_id)',
        'push_subscription USING btree (session_id)',
        'push_subscription USING btree (user_id)',
        'reaction USING btree (issue_id)',
        'saved_view USING btree (shared_with_team_id) WHERE (shared_with_team_id IS NOT NULL)',
        'saved_view USING btree (user_id)',
        'saved_view USING btree (workspace_id)',
        'sentry_issue_link USING btree (issue_id)',
        'session USING btree (expires_at)',
        'session USING btree (user_id)',
        'sign_in_request USING btree (email)',
        'sign_in_request USING btree (expires_at)',
        'team_member USING btree (user_id)',
        'team USING btree (parent_id)',
        'team_status USING btree (workspace_id)',
        'team USING btree (workspace_id)',
        'webhook_delivery USING btree (created_at)',
        'webhook_delivery USING btree (next_attempt_at) WHERE ((next_attempt_at IS NOT NULL) AND (delivered_at IS NULL))',
        'webhook_delivery USING btree (webhook_id, created_at)',
        'webhook USING btree (workspace_id, created_at)',
        'workspace_member USING btree (user_id) WHERE (removed_at IS NULL)',
      ]);
    });
  });
});
