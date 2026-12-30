import { type SyncEntity, syncEntities } from '@thrustq/shared';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Transaction } from '../database/database.js';
import {
  activityEvent,
  activityEventRef,
  assignmentMarker,
  change,
  comment,
  issue,
  issueAlias,
  reaction,
  savedView,
  teamMember,
  teamStatus,
} from '../database/schema.js';
import { scopeVisibleTo } from '../permission/visibility.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createActivityEvent,
  createActivityEventRef,
  createComment,
  createCycle,
  createDashboard,
  createDocument,
  createDocumentComment,
  createDocumentTemplate,
  createFavorite,
  createGitSettings,
  createGroupCollapse,
  createInitiative,
  createInitiativeProject,
  createInitiativeUpdate,
  createIssue,
  createIssueAlias,
  createIssueGithub,
  createIssueGitLink,
  createIssueLabel,
  createIssueRelation,
  createIssueReminder,
  createIssueSubscription,
  createIssueTemplate,
  createLabel,
  createMilestone,
  createNotification,
  createNotificationPreference,
  createPageNotification,
  createPageSubscription,
  createProject,
  createProjectMember,
  createProjectUpdate,
  createProjectUpdateComment,
  createProjectUpdateReaction,
  createSavedView,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
  takeIssueNumber,
} from '../test/factories.js';
import { createLeakFixture } from '../test/leak.js';
import {
  type ChangeScope,
  changeTargetsOfRows,
  currentChangeTargets,
  currentScopesIn,
  scopeColumnRules,
  scopeQuery,
  scopeViolations,
  syncScopeOf,
} from './change-scope.js';
import { changes } from './change-writer.js';
import { syncTables } from './sync-rows.js';

const scope = (columns: Partial<ChangeScope> = {}): ChangeScope => ({
  projectId: null,
  refProjectId: null,
  teamId: null,
  userId: null,
  ...columns,
});

describe.runIf(hasTestDatabase)('change writer: scopes', () => {
  const database = setupTestDatabase();
  const transaction = <T>(work: (tx: Transaction) => Promise<T>) => database.db.transaction(work);

  /** The changes written after `seq` in the workspace, in order. */
  const changesAfter = (workspaceId: string, seq: number) =>
    database.db
      .select({
        seq: change.seq,
        entity: change.entity,
        entityId: change.entityId,
        op: change.op,
        projectId: change.projectId,
        refProjectId: change.refProjectId,
        teamId: change.teamId,
        userId: change.userId,
      })
      .from(change)
      .where(and(eq(change.workspaceId, workspaceId), gt(change.seq, seq)))
      .orderBy(asc(change.seq));

  const lastSeq = async (workspaceId: string) => {
    const rows = await changesAfter(workspaceId, 0);
    return rows.at(-1)?.seq ?? 0;
  };

  /** Records an upsert of the row and returns the change it wrote in `workspaceId`. */
  async function upserted(entity: SyncEntity, id: string, workspaceId: string) {
    const before = await lastSeq(workspaceId);
    await transaction((tx) => changes.upsert(tx, entity, id));
    const written = await changesAfter(workspaceId, before);
    expect(written).toHaveLength(1);
    const [{ seq: _seq, ...rest }] = written as [(typeof written)[number]];
    return rest;
  }

  // The "Sync scopes" table of the data model, and "Rows on the wire" of the sync protocol, one entity at a time.
  describe('per entity', () => {
    let f: Awaited<ReturnType<typeof fixture>>;

    async function fixture() {
      const db = database.db;
      const workspace = await createWorkspace(db);
      const workspaceId = workspace.id;
      const owner = await createWorkspaceMember(db, { workspaceId, role: 'owner' });
      const team = await createTeam(db, { workspaceId });
      const member = await createTeamMember(db, { teamId: team.id });
      const theCycle = await createCycle(db, { teamId: team.id });
      const project = await createProject(db, { teamId: team.id, access: 'private' });
      const projectMember = await createProjectMember(db, { projectId: project.id, userId: member.userId });
      const theMilestone = await createMilestone(db, { projectId: project.id });
      const projectUpdate = await createProjectUpdate(db, { projectId: project.id, authorId: owner.userId });
      const updateComment = await createProjectUpdateComment(db, {
        projectUpdateId: projectUpdate.id,
        authorId: owner.userId,
      });
      const updateReaction = await createProjectUpdateReaction(db, {
        projectUpdateId: projectUpdate.id,
        userId: owner.userId,
      });
      const goal = await createInitiative(db, { workspaceId, creatorId: owner.userId });
      const goalProject = await createInitiativeProject(db, { initiativeId: goal.id, projectId: project.id });
      const goalUpdate = await createInitiativeUpdate(db, { initiativeId: goal.id, authorId: owner.userId });
      const theIssue = await createIssue(db, {
        projectId: project.id,
        creatorId: owner.userId,
        assigneeId: member.userId,
      });
      const [currentAlias] = await db.select().from(issueAlias).where(eq(issueAlias.issueId, theIssue.id));
      // An ID from another project of the workspace: an old ID from before a move.
      const oldAlias = await createIssueAlias(db, { issueId: theIssue.id });
      const label = await createLabel(db, { workspaceId });
      const issueLabel = await createIssueLabel(db, { issueId: theIssue.id, labelId: label.id });
      const theComment = await createComment(db, { issueId: theIssue.id, authorId: owner.userId });
      const event = await createActivityEvent(db, { issueId: theIssue.id, actorId: owner.userId });
      const moved = await createActivityEvent(db, { issueId: theIssue.id, actorId: owner.userId, kind: 'moved' });
      const fromRef = await createActivityEventRef(db, { activityEventId: moved.id, side: 'from' });
      const toRef = await createActivityEventRef(db, { activityEventId: moved.id, side: 'to' });
      const view = await createSavedView(db, { userId: member.userId, workspaceId });
      const theNotification = await createNotification(db, { issueId: theIssue.id, userId: member.userId });
      const subscription = await createIssueSubscription(db, { issueId: theIssue.id, userId: member.userId });
      const reminder = await createIssueReminder(db, { issueId: theIssue.id, userId: member.userId });
      const preference = await createNotificationPreference(db, { userId: member.userId, workspaceId });
      const pageNote = await createPageNotification(db, {
        userId: member.userId,
        workspaceId,
        initiativeId: goal.id,
      });
      const pageFollow = await createPageSubscription(db, {
        userId: member.userId,
        workspaceId,
        initiativeId: goal.id,
      });
      const collapse = await createGroupCollapse(db, { userId: member.userId, workspaceId });
      const kept = await createFavorite(db, { userId: member.userId, workspaceId, targetId: theIssue.id });
      const gitLink = await createIssueGitLink(db, { issueId: theIssue.id });
      const gitSettings = await createGitSettings(db, { workspaceId });
      const template = await createIssueTemplate(db, {
        workspaceId,
        createdBy: owner.userId,
        teamId: team.id,
        projectId: project.id,
      });
      const theDocument = await createDocument(db, { workspaceId, creatorId: owner.userId, projectId: project.id });
      const documentComment = await createDocumentComment(db, { documentId: theDocument.id });
      const [marker] = await db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, theIssue.id));
      if (!currentAlias || !marker) throw new Error('fixture: createIssue writes the alias and the marker');
      return {
        workspaceId,
        owner,
        team,
        member,
        cycle: theCycle,
        project,
        projectMember,
        milestone: theMilestone,
        projectUpdate,
        updateComment,
        updateReaction,
        goal,
        goalProject,
        goalUpdate,
        issue: theIssue,
        currentAlias,
        oldAlias,
        label,
        issueLabel,
        comment: theComment,
        event,
        fromRef,
        toRef,
        marker,
        view,
        notification: theNotification,
        subscription,
        reminder,
        preference,
        pageNote,
        pageFollow,
        collapse,
        kept,
        gitLink,
        gitSettings,
        template,
        document: theDocument,
        documentComment,
      };
    }

    beforeAll(async () => {
      f = await fixture();
    });

    const cases: Record<SyncEntity, () => Promise<void>> = {
      workspace: async () => {
        expect(await upserted('workspace', f.workspaceId, f.workspaceId)).toEqual({
          entity: 'workspace',
          entityId: f.workspaceId,
          op: 'upsert',
          ...scope(),
        });
      },
      user: async () => {
        // Written once to every workspace the person is or was a member of, with no scope.
        const elsewhere = await createWorkspace(database.db);
        await createWorkspaceMember(database.db, {
          workspaceId: elsewhere.id,
          userId: f.owner.userId,
          removedAt: new Date(),
        });
        const notTheirs = await createWorkspace(database.db);
        const before = await Promise.all([f.workspaceId, elsewhere.id, notTheirs.id].map(lastSeq));
        await transaction((tx) => changes.upsert(tx, 'user', f.owner.userId));
        const expected = { entity: 'user', entityId: f.owner.userId, op: 'upsert', ...scope() };
        expect(await changesAfter(f.workspaceId, before[0] ?? 0)).toMatchObject([expected]);
        expect(await changesAfter(elsewhere.id, before[1] ?? 0)).toMatchObject([expected]);
        expect(await changesAfter(notTheirs.id, before[2] ?? 0)).toEqual([]);
      },
      workspace_member: async () => {
        expect(await upserted('workspace_member', f.owner.id, f.workspaceId)).toMatchObject(scope());
      },
      label: async () => {
        expect(await upserted('label', f.label.id, f.workspaceId)).toMatchObject(scope());
      },
      team: async () => {
        expect(await upserted('team', f.team.id, f.workspaceId)).toMatchObject(scope({ teamId: f.team.id }));
      },
      team_member: async () => {
        expect(await upserted('team_member', f.member.id, f.workspaceId)).toMatchObject(scope({ teamId: f.team.id }));
      },
      team_status: async () => {
        const [row] = await database.db.select().from(teamStatus).where(eq(teamStatus.teamId, f.team.id)).limit(1);
        expect(await upserted('team_status', row?.id ?? '', f.workspaceId)).toMatchObject(scope({ teamId: f.team.id }));
      },
      cycle: async () => {
        expect(await upserted('cycle', f.cycle.id, f.workspaceId)).toMatchObject(scope({ teamId: f.team.id }));
      },
      project: async () => {
        expect(await upserted('project', f.project.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      milestone: async () => {
        expect(await upserted('milestone', f.milestone.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      project_update: async () => {
        expect(await upserted('project_update', f.projectUpdate.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      initiative: async () => {
        expect(await upserted('initiative', f.goal.id, f.workspaceId)).toMatchObject(scope());
      },
      initiative_project: async () => {
        expect(await upserted('initiative_project', f.goalProject.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      initiative_update: async () => {
        expect(await upserted('initiative_update', f.goalUpdate.id, f.workspaceId)).toMatchObject(scope());
      },
      project_update_comment: async () => {
        expect(await upserted('project_update_comment', f.updateComment.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      project_update_reaction: async () => {
        expect(await upserted('project_update_reaction', f.updateReaction.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      project_member: async () => {
        expect(await upserted('project_member', f.projectMember.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      issue: async () => {
        expect(await upserted('issue', f.issue.id, f.workspaceId)).toMatchObject(scope({ projectId: f.project.id }));
      },
      issue_alias: async () => {
        // The current ID: the issue's project only. An old ID from another project also names that project.
        expect(await upserted('issue_alias', f.currentAlias.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
        expect(f.oldAlias.projectId).not.toBe(f.project.id);
        expect(await upserted('issue_alias', f.oldAlias.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id, refProjectId: f.oldAlias.projectId }),
        );
      },
      issue_relation: async () => {
        // The issue's project, and the other issue's project as a reference when it is another one.
        const sameProject = await createIssue(database.db, { projectId: f.project.id, creatorId: f.owner.userId });
        const within = await createIssueRelation(database.db, { issueId: f.issue.id, relatedIssueId: sameProject.id });
        expect(await upserted('issue_relation', within.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
        // To an issue of another project: both projects, the issue's own first.
        const elsewhere = await createIssueRelation(database.db, { issueId: f.issue.id });
        const [theirs] = await database.db.select().from(issue).where(eq(issue.id, elsewhere.relatedIssueId));
        expect(theirs?.projectId).not.toBe(f.project.id);
        expect(await upserted('issue_relation', elsewhere.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id, refProjectId: theirs?.projectId }),
        );
      },
      issue_label: async () => {
        expect(await upserted('issue_label', f.issueLabel.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      comment: async () => {
        expect(await upserted('comment', f.comment.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      reaction: async () => {
        const [made] = await database.db
          .insert(reaction)
          .values({ issueId: f.issue.id, commentId: f.comment.id, userId: f.owner.userId, emoji: '👍' })
          .returning();
        expect(await upserted('reaction', made?.id ?? '', f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      activity_event: async () => {
        expect(await upserted('activity_event', f.event.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      activity_event_ref: async () => {
        // Always both: the issue's project and the project the reference names.
        expect(await upserted('activity_event_ref', f.fromRef.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id, refProjectId: f.fromRef.projectId }),
        );
        expect(await upserted('activity_event_ref', f.toRef.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id, refProjectId: f.project.id }),
        );
      },
      assignment_marker: async () => {
        expect(await upserted('assignment_marker', f.marker.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id, userId: f.member.userId }),
        );
      },
      saved_view: async () => {
        // Personal: the user scope only, the view's own project or team is not a scope column.
        expect(await upserted('saved_view', f.view.id, f.workspaceId)).toMatchObject(
          scope({ userId: f.member.userId }),
        );
        // Shared with a team (#444): the team scope, no person. A view of a project also names the project, so a team
        // member who can't see it is not sent it.
        const db = database.db;
        const teamView = await createSavedView(db, {
          userId: f.member.userId,
          workspaceId: f.workspaceId,
          scope: 'team',
          teamId: f.team.id,
          sharedWithTeamId: f.team.id,
        });
        expect(await upserted('saved_view', teamView.id, f.workspaceId)).toMatchObject(scope({ teamId: f.team.id }));
        const projectView = await createSavedView(db, {
          userId: f.member.userId,
          workspaceId: f.workspaceId,
          scope: 'project',
          projectId: f.project.id,
          sharedWithTeamId: f.team.id,
        });
        expect(await upserted('saved_view', projectView.id, f.workspaceId)).toMatchObject(
          scope({ teamId: f.team.id, projectId: f.project.id }),
        );
        // Unshared again: the person's own.
        await db.update(savedView).set({ sharedWithTeamId: null }).where(eq(savedView.id, projectView.id));
        expect(await upserted('saved_view', projectView.id, f.workspaceId)).toMatchObject(
          scope({ userId: f.member.userId }),
        );
      },
      // Personal: the creator's. Shared: the team's, with no person (#777).
      dashboard: async () => {
        const db = database.db;
        const own = await createDashboard(db, { userId: f.member.userId, workspaceId: f.workspaceId });
        expect(await upserted('dashboard', own.id, f.workspaceId)).toMatchObject(scope({ userId: f.member.userId }));
        const shared = await createDashboard(db, {
          userId: f.member.userId,
          workspaceId: f.workspaceId,
          sharedWithTeamId: f.team.id,
        });
        expect(await upserted('dashboard', shared.id, f.workspaceId)).toMatchObject(scope({ teamId: f.team.id }));
      },
      // The person's own, like a marker: `user_id` and the issue's project.
      notification: async () => {
        expect(await upserted('notification', f.notification.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id, userId: f.member.userId }),
        );
      },
      issue_reminder: async () => {
        expect(await upserted('issue_reminder', f.reminder.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id, userId: f.member.userId }),
        );
      },
      issue_subscription: async () => {
        expect(await upserted('issue_subscription', f.subscription.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id, userId: f.member.userId }),
        );
      },
      // The user scope only, like a saved view: a setting names no issue.
      notification_preference: async () => {
        expect(await upserted('notification_preference', f.preference.id, f.workspaceId)).toMatchObject(
          scope({ userId: f.member.userId }),
        );
      },
      // The user scope only, the same (#449).
      group_collapse: async () => {
        expect(await upserted('group_collapse', f.collapse.id, f.workspaceId)).toMatchObject(
          scope({ userId: f.member.userId }),
        );
      },
      // An initiative's names no project: only the person.
      page_notification: async () => {
        expect(await upserted('page_notification', f.pageNote.id, f.workspaceId)).toMatchObject(
          scope({ userId: f.member.userId }),
        );
      },
      page_subscription: async () => {
        expect(await upserted('page_subscription', f.pageFollow.id, f.workspaceId)).toMatchObject(
          scope({ userId: f.member.userId }),
        );
      },
      // The same (#699): a favorite names no project.
      favorite: async () => {
        expect(await upserted('favorite', f.kept.id, f.workspaceId)).toMatchObject(scope({ userId: f.member.userId }));
      },
      // Under the issue, like a label (#693).
      issue_git_link: async () => {
        expect(await upserted('issue_git_link', f.gitLink.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      issue_github: async () => {
        const onGithub = await createIssueGithub(database.db, { issueId: f.issue.id });
        expect(await upserted('issue_github', onGithub.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
      git_settings: async () => {
        expect(await upserted('git_settings', f.gitSettings.id, f.workspaceId)).toMatchObject(scope());
      },
      // The project it names, else its team, else the workspace (#703).
      issue_template: async () => {
        expect(await upserted('issue_template', f.template.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
        const createdBy = f.owner.userId;
        const teams = await createIssueTemplate(database.db, {
          workspaceId: f.workspaceId,
          createdBy,
          teamId: f.team.id,
        });
        expect(await upserted('issue_template', teams.id, f.workspaceId)).toMatchObject(scope({ teamId: f.team.id }));
        const everyones = await createIssueTemplate(database.db, { workspaceId: f.workspaceId, createdBy });
        expect(await upserted('issue_template', everyones.id, f.workspaceId)).toMatchObject(scope());
      },
      // The team's, else the workspace's (#810).
      document_template: async () => {
        const createdBy = f.owner.userId;
        const teams = await createDocumentTemplate(database.db, {
          workspaceId: f.workspaceId,
          createdBy,
          teamId: f.team.id,
        });
        expect(await upserted('document_template', teams.id, f.workspaceId)).toMatchObject(
          scope({ teamId: f.team.id }),
        );
        const everyones = await createDocumentTemplate(database.db, { workspaceId: f.workspaceId, createdBy });
        expect(await upserted('document_template', everyones.id, f.workspaceId)).toMatchObject(scope());
      },
      // A document is where its place is: a project, a team, or the workspace (#710).
      document: async () => {
        expect(await upserted('document', f.document.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
        const teams = await createDocument(database.db, { workspaceId: f.workspaceId, teamId: f.team.id });
        expect(await upserted('document', teams.id, f.workspaceId)).toMatchObject(scope({ teamId: f.team.id }));
        const everyones = await createDocument(database.db, { workspaceId: f.workspaceId });
        expect(await upserted('document', everyones.id, f.workspaceId)).toMatchObject(scope());
      },
      // Its comments are where it is.
      document_comment: async () => {
        expect(await upserted('document_comment', f.documentComment.id, f.workspaceId)).toMatchObject(
          scope({ projectId: f.project.id }),
        );
      },
    };

    for (const entity of syncEntities) {
      it(`${entity}`, () => cases[entity]());
    }

    it('takes the scope of rows under an issue from its current project', async () => {
      const other = await createProject(database.db, { workspaceId: f.workspaceId });
      const { id: issueId } = await createIssue(database.db, { projectId: f.project.id, creatorId: f.owner.userId });
      const { id: commentId } = await createComment(database.db, { issueId, authorId: f.owner.userId });
      // Moved without the change writer: only the scope's source changes.
      const number = await takeIssueNumber(database.db, other.id);
      await database.db.update(issue).set({ projectId: other.id, number }).where(eq(issue.id, issueId));
      expect(await upserted('comment', commentId, f.workspaceId)).toMatchObject(scope({ projectId: other.id }));
    });

    // The pull's snapshot and consistency check read scopes with `scopeQuery`; the change writer with the rules in
    // TypeScript. Both must give every row the same scope (sync-protocol.md, step 8: "the server uses one function").
    it('gives every row the same scope in SQL as the change writer does', async () => {
      for (const entity of syncEntities) {
        if (!syncTables[entity]) continue;
        const { rows } = await database.db.execute<{ id: string }>(
          sql`select distinct id from (${scopeQuery(entity)}) as scope where workspace_id = ${f.workspaceId}`,
        );
        expect(rows.length, entity).toBeGreaterThan(0);
        const ids = rows.map((row) => row.id);
        const written = (await currentChangeTargets(database.db, entity, ids)).filter(
          (target) => target.workspaceId === f.workspaceId,
        );
        const read = await currentScopesIn(database.db, entity, f.workspaceId, ids);
        expect(written, entity).toHaveLength(ids.length);
        for (const { entityId, workspaceId: _w, ...columns } of written) {
          expect(read.get(entityId), `${entity} ${entityId}`).toEqual(columns);
        }
      }
    });

    // The registration point (`syncScopeOf`): every entity is in one scope, and every row of it, written by the
    // change writer or read by the pull's scope query, has exactly the columns that scope sets.
    it('gives every row the columns of the scope its entity is registered in', async () => {
      for (const entity of syncEntities) {
        if (!syncTables[entity]) continue;
        const { rows } = await database.db.execute<{ id: string }>(
          sql`select distinct id from (${scopeQuery(entity)}) as scope where workspace_id = ${f.workspaceId}`,
        );
        const read = await currentScopesIn(
          database.db,
          entity,
          f.workspaceId,
          rows.map((row) => row.id),
        );
        for (const [id, columns] of read) expect(scopeViolations(entity, columns), `${entity} ${id}`).toEqual([]);
      }
    });

    it('registers the data model scopes', () => {
      const byScope = (wanted: string) => syncEntities.filter((entity) => syncScopeOf[entity] === wanted);
      expect(byScope('workspace')).toEqual([
        'workspace',
        'user',
        'workspace_member',
        'label',
        'initiative',
        'initiative_update',
        'git_settings',
      ]);
      expect(byScope('team')).toEqual(['team', 'team_member', 'team_status', 'cycle']);
      expect(byScope('shared')).toEqual(['saved_view', 'dashboard']);
      expect(byScope('template')).toEqual(['issue_template', 'document', 'document_comment', 'document_template']);
      expect(byScope('user')).toEqual([
        'assignment_marker',
        'notification',
        'page_notification',
        'page_subscription',
        'issue_reminder',
        'issue_subscription',
        'notification_preference',
        'group_collapse',
        'favorite',
      ]);
      expect(scopeColumnRules.user).toMatchObject({ userId: 'always', teamId: 'maybe' });
      expect(scopeColumnRules.shared).toMatchObject({ userId: 'maybe', teamId: 'maybe', refProjectId: 'never' });
    });

    it('refuses a change whose columns are not those of its scope', async () => {
      expect(scopeViolations('label', scope({ teamId: f.team.id }))).toEqual(['teamId']);
      expect(scopeViolations('team_member', scope())).toEqual(['teamId']);
      expect(scopeViolations('assignment_marker', scope({ projectId: f.project.id }))).toEqual(['userId']);
      expect(
        scopeViolations('activity_event_ref', scope({ projectId: f.project.id, refProjectId: f.project.id })),
      ).toEqual([]);
      // A saved view is the person's or a team's, never both and never neither (#444).
      expect(scopeViolations('saved_view', scope({ userId: f.member.userId }))).toEqual([]);
      expect(scopeViolations('saved_view', scope({ teamId: f.team.id, projectId: f.project.id }))).toEqual([]);
      expect(scopeViolations('saved_view', scope({ userId: f.member.userId, teamId: f.team.id }))).toEqual([
        'teamId',
        'userId',
      ]);
      expect(scopeViolations('saved_view', scope())).toEqual(['teamId', 'userId']);
      expect(scopeViolations('saved_view', scope({ userId: f.member.userId, projectId: f.project.id }))).toEqual([
        'projectId',
      ]);
      // A rule that disagrees with the registration fails the write: a saved view without its person or its team.
      await expect(
        changeTargetsOfRows(database.db, 'saved_view', [
          {
            id: '01939000-0000-7000-8000-000000000002',
            workspaceId: f.workspaceId,
            userId: null as unknown as string,
            sharedWithTeamId: null,
            projectId: null,
          },
        ]),
      ).rejects.toThrow(/saved_view .* is in the shared scope, but its rule gives it teamId, userId wrong/);
    });

    it('refuses a row that does not exist', async () => {
      await expect(
        transaction((tx) => changes.upsert(tx, 'comment', '01939000-0000-7000-8000-00000000dead')),
      ).rejects.toThrow(/comment .* does not exist/);
    });
  });

  describe('deletes', () => {
    it('take the scope of the deleted row', async () => {
      const db = database.db;
      const { id: teamId, workspaceId } = await createTeam(db);
      const project = await createProject(db, { teamId });
      const { id: commentId } = await createComment(db, {
        issueId: (await createIssue(db, { projectId: project.id })).id,
      });
      const member = await createTeamMember(db, { teamId });
      const before = await lastSeq(workspaceId);

      await transaction(async (tx) => {
        const deletedComments = await tx.delete(comment).where(eq(comment.id, commentId)).returning();
        await changes.delete(tx, 'comment', deletedComments);
        const [deletedMember] = await tx.delete(teamMember).where(eq(teamMember.id, member.id)).returning();
        if (deletedMember) await changes.delete(tx, 'team_member', deletedMember);
      });

      expect(await changesAfter(workspaceId, before)).toEqual([
        { seq: before + 1, entity: 'comment', entityId: commentId, op: 'delete', ...scope({ projectId: project.id }) },
        { seq: before + 2, entity: 'team_member', entityId: member.id, op: 'delete', ...scope({ teamId }) },
      ]);
    });
  });

  describe('a move', () => {
    it('deletes the issue under the old project, then upserts it and every row under it under the new one', async () => {
      const db = database.db;
      const workspace = await createWorkspace(db);
      const workspaceId = workspace.id;
      const owner = await createWorkspaceMember(db, { workspaceId, role: 'owner' });
      const from = await createProject(db, { teamId: (await createTeam(db, { workspaceId })).id });
      const to = await createProject(db, { teamId: (await createTeam(db, { workspaceId })).id });
      const seesFrom = (await createTeamMember(db, { teamId: from.teamId })).userId;
      const seesTo = (await createTeamMember(db, { teamId: to.teamId })).userId;

      const moving = await createIssue(db, { projectId: from.id, creatorId: owner.userId, assigneeId: owner.userId });
      const [oldAlias] = await db.select().from(issueAlias).where(eq(issueAlias.issueId, moving.id));
      const label = await createIssueLabel(db, { issueId: moving.id });
      const note = await createComment(db, { issueId: moving.id, authorId: owner.userId });
      const [marker] = await db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, moving.id));
      const theNotification = await createNotification(db, { issueId: moving.id, userId: owner.userId });
      const subscription = await createIssueSubscription(db, { issueId: moving.id, userId: owner.userId });
      const before = await lastSeq(workspaceId);

      // What `issue.move` writes, then its changes.
      const { newAlias, refs } = await transaction(async (tx) => {
        const number = await takeIssueNumber(tx, to.id);
        await tx.update(issue).set({ projectId: to.id, number }).where(eq(issue.id, moving.id));
        const [newAlias] = await tx
          .insert(issueAlias)
          .values({ issueId: moving.id, projectId: to.id, number })
          .returning();
        const [moved] = await tx
          .insert(activityEvent)
          .values({ issueId: moving.id, actorId: owner.userId, kind: 'moved', data: {} })
          .returning();
        if (!moved) throw new Error('no event');
        const refs = await tx
          .insert(activityEventRef)
          .values([
            { activityEventId: moved.id, side: 'from', projectId: from.id, number: moving.number },
            { activityEventId: moved.id, side: 'to', projectId: to.id, number },
          ])
          .returning();
        await changes.issueMoved(tx, { issueId: moving.id, fromProjectId: from.id });
        return { newAlias, refs };
      });

      const written = await changesAfter(workspaceId, before);
      const under = scope({ projectId: to.id });
      const entry = (entity: string, entityId: string | undefined, op: string, columns: ChangeScope) => ({
        entity,
        entityId,
        op,
        ...columns,
      });
      expect(written.map(({ seq: _seq, ...rest }) => rest)).toEqual([
        entry('issue', moving.id, 'delete', scope({ projectId: from.id })),
        entry('issue', moving.id, 'upsert', under),
        ...[oldAlias, newAlias]
          .sort((a, b) => (a?.id ?? '').localeCompare(b?.id ?? ''))
          .map((alias) =>
            entry(
              'issue_alias',
              alias?.id,
              'upsert',
              alias?.projectId === from.id ? scope({ projectId: to.id, refProjectId: from.id }) : under,
            ),
          ),
        entry('issue_label', label.id, 'upsert', under),
        entry('comment', note.id, 'upsert', under),
        // `issue_created`, `comment_created` and `moved`.
        ...(await db.select().from(activityEvent).where(eq(activityEvent.issueId, moving.id)))
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((event) => entry('activity_event', event.id, 'upsert', under)),
        ...refs
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((ref) =>
            entry('activity_event_ref', ref.id, 'upsert', scope({ projectId: to.id, refProjectId: ref.projectId })),
          ),
        entry('assignment_marker', marker?.id, 'upsert', scope({ projectId: to.id, userId: owner.userId })),
        entry('notification', theNotification.id, 'upsert', scope({ projectId: to.id, userId: owner.userId })),
        entry('issue_subscription', subscription.id, 'upsert', scope({ projectId: to.id, userId: owner.userId })),
      ]);
      expect(written.map((row) => row.seq)).toEqual(written.map((_, i) => before + 1 + i));

      // Through the pull's filter: who sees only the old project gets only the delete; who sees only the new one
      // gets everything but the rows that name the old project (and the assignee's marker); the assignee, an owner
      // who sees both, gets everything.
      const received = async (userId: string) =>
        (
          await database.db
            .select({ entity: change.entity, op: change.op, entityId: change.entityId })
            .from(change)
            .where(and(eq(change.workspaceId, workspaceId), gt(change.seq, before), scopeVisibleTo(userId, change)))
            .orderBy(asc(change.seq))
        ).map((row) => `${row.op} ${row.entity}`);
      expect(await received(seesFrom)).toEqual(['delete issue']);
      const namesOld = [oldAlias?.id, refs.find((ref) => ref.side === 'from')?.id];
      expect(await received(seesTo)).toEqual(
        written
          .filter((row) => row.op === 'upsert' && !namesOld.includes(row.entityId) && row.userId === null)
          .map((row) => `upsert ${row.entity}`),
      );
      expect(await received(owner.userId)).toHaveLength(written.length);
    });

    it('refuses an issue that is still in the project', async () => {
      const { id: issueId, projectId } = await createIssue(database.db);
      await expect(transaction((tx) => changes.issueMoved(tx, { issueId, fromProjectId: projectId }))).rejects.toThrow(
        /still in that project/,
      );
    });
  });

  describe('through the pull filter', () => {
    it('reaches exactly the people who can see every project a change names', async () => {
      const fixture = await createLeakFixture(database.db);
      const workspaceId = fixture.workspace.id;
      // An old ID of the public issue from the private project: named by both.
      const alias = await createIssueAlias(database.db, {
        issueId: fixture.public.issue.id,
        projectId: fixture.private.project.id,
      });
      const before = await lastSeq(workspaceId);
      await transaction(async (tx) => {
        await changes.upsert(tx, 'issue', [fixture.public.issue.id, fixture.private.issue.id]);
        await changes.upsert(tx, 'comment', [fixture.public.comment.id, fixture.private.comment.id]);
        await changes.upsert(tx, 'issue_alias', alias.id);
        await changes.upsert(tx, 'team', fixture.team.id);
      });

      for (const viewer of Object.values(fixture.viewers)) {
        const rows = await database.db
          .select({ entityId: change.entityId })
          .from(change)
          .where(
            and(
              eq(change.workspaceId, workspaceId),
              gt(change.seq, before),
              scopeVisibleTo(viewer.actor.userId, change),
            ),
          );
        const expected = [
          ...(viewer.sees.public ? [fixture.public.issue.id, fixture.public.comment.id] : []),
          ...(viewer.sees.private ? [fixture.private.issue.id, fixture.private.comment.id] : []),
          ...(viewer.sees.public && viewer.sees.private ? [alias.id] : []),
          // Everyone who sees a project of the team sees the team.
          ...(viewer.sees.public ? [fixture.team.id] : []),
        ];
        expect(rows.map((row) => row.entityId).sort(), viewer.name).toEqual(expected.sort());
      }
    });
  });
});
