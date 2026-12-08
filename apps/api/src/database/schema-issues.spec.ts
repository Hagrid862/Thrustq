import { activityEventKindSchema, issuePrioritySchema, issueStatusSchema, labelColorSchema } from '@thrustq/shared';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createActivityEvent,
  createActivityEventRef,
  createAssignmentMarker,
  createComment,
  createIssue,
  createIssueAlias,
  createIssueLabel,
  createLabel,
  createProject,
  createUser,
  createWorkspace,
  takeIssueNumber,
} from '../test/factories.js';
import { CHECK, expectViolation, FOREIGN_KEY, RESTRICT, UNIQUE } from '../test/violations.js';
import {
  activityEvent,
  activityEventRef,
  assignmentMarker,
  comment,
  issue,
  issueAlias,
  issueLabel,
  label,
  project,
  user,
} from './schema.js';

describe.runIf(hasTestDatabase)('schema: issues, labels, comments, Activity', () => {
  const database = setupTestDatabase();

  const aliasesOf = (issueId: string) =>
    database.db.select().from(issueAlias).where(eq(issueAlias.issueId, issueId)).orderBy(issueAlias.id);

  /** What `issue.move` writes to `issue` and `issue_alias`. */
  const move = (issueId: string, projectId: string) =>
    database.db.transaction(async (tx) => {
      const number = await takeIssueNumber(tx, projectId);
      await tx.update(issue).set({ projectId, number }).where(eq(issue.id, issueId));
      await tx.insert(issueAlias).values({ issueId, projectId, number });
      return number;
    });

  describe('issue number', () => {
    it('is unique in a project, and free in another one', async () => {
      const { projectId, number } = await createIssue(database.db);
      await expectViolation(createIssue(database.db, { projectId, number }), UNIQUE, 'issue_project_id_number_unique');
      expect((await createIssue(database.db, { number })).number).toBe(number);
    });

    it('comes from the project counter, and the issue starts with it as its only ID', async () => {
      const { id: projectId } = await createProject(database.db);
      const first = await createIssue(database.db, { projectId });
      const second = await createIssue(database.db, { projectId });
      expect([first.number, second.number]).toEqual([1, 2]);
      expect(await aliasesOf(second.id)).toMatchObject([{ projectId, number: 2 }]);
    });

    it('is never given again after a move, also not when the issue moves back', async () => {
      const { id: from, workspaceId } = await createProject(database.db);
      const { id: to } = await createProject(database.db, { workspaceId });
      const moved = await createIssue(database.db, { projectId: from });

      await move(moved.id, to);
      // `issue` no longer holds the old number, so only the alias keeps it taken.
      await expectViolation(
        createIssue(database.db, { projectId: from, number: moved.number }),
        UNIQUE,
        'issue_alias_project_id_number_unique',
      );
      expect(await database.db.select().from(issue).where(eq(issue.projectId, from))).toEqual([]);
      expect((await createIssue(database.db, { projectId: from })).number).toBe(moved.number + 1);

      const back = await move(moved.id, from);
      expect(back).toBe(moved.number + 2);
      expect(await aliasesOf(moved.id)).toMatchObject([
        { projectId: from, number: moved.number },
        { projectId: to, number: 1 },
        { projectId: from, number: back },
      ]);
    });

    it('is not given twice when issues are created at the same time', async () => {
      const { id: projectId } = await createProject(database.db);
      const creatorId = (await createUser(database.db)).id;
      const created = await Promise.all(
        Array.from({ length: 8 }, () => createIssue(database.db, { projectId, creatorId })),
      );
      expect(created.map((row) => row.number).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('is resolved from an old ID to the issue, through the alias', async () => {
      const row = await createIssue(database.db);
      const old = await createIssueAlias(database.db, { issueId: row.id });
      const [found] = await database.db
        .select({ id: issue.id, projectId: issue.projectId })
        .from(issueAlias)
        .innerJoin(issue, eq(issue.id, issueAlias.issueId))
        .where(and(eq(issueAlias.projectId, old.projectId), eq(issueAlias.number, old.number)));
      expect(found).toEqual({ id: row.id, projectId: row.projectId });
    });
  });

  describe('issue', () => {
    it('starts in the backlog, without priority, description, assignee, parent or due date', async () => {
      const [row] = await database.db
        .insert(issue)
        .values({
          projectId: (await createProject(database.db)).id,
          creatorId: (await createUser(database.db)).id,
          number: 1,
          title: 'Defaults',
        })
        .returning();
      expect(row).toMatchObject({
        status: 'backlog',
        priority: 'none',
        description: '',
        descriptionVersion: 0,
        assigneeId: null,
        parentId: null,
        dueDate: null,
      });
    });

    it('keeps its due date as a day', async () => {
      expect((await createIssue(database.db, { dueDate: '2027-01-31' })).dueDate).toBe('2027-01-31');
    });

    it('knows the shared statuses and priorities, and no others', async () => {
      const { id: projectId } = await createProject(database.db);
      for (const status of issueStatusSchema.options) await createIssue(database.db, { projectId, status });
      for (const priority of issuePrioritySchema.options) await createIssue(database.db, { projectId, priority });
      await expectViolation(
        createIssue(database.db, { projectId, status: 'triage' as 'todo' }),
        CHECK,
        'issue_status_check',
      );
      await expectViolation(
        createIssue(database.db, { projectId, priority: 'p1' as 'low' }),
        CHECK,
        'issue_priority_check',
      );
    });

    it('has a title of 1 to 255 characters after trimming', async () => {
      const longest = 'ż'.repeat(255);
      await createIssue(database.db, { title: ` ${longest}\n` });
      for (const title of ['', ' \t\r\n', `${longest}a`]) {
        await expectViolation(createIssue(database.db, { title }), CHECK, 'issue_title_check');
      }
    });

    it('has a description of up to 100,000 characters', async () => {
      await createIssue(database.db, { description: '🚀'.repeat(100_000) });
      await expectViolation(
        createIssue(database.db, { description: 'a'.repeat(100_001) }),
        CHECK,
        'issue_description_check',
      );
    });

    it('moves updated_at on every update', async () => {
      const longAgo = new Date('2020-01-01T00:00:00Z');
      const row = await createIssue(database.db, { updatedAt: longAgo });
      const [updated] = await database.db.update(issue).set({ status: 'done' }).where(eq(issue.id, row.id)).returning();
      expect(updated?.updatedAt.getTime()).toBeGreaterThan(longAgo.getTime());
    });
  });

  describe('sub-issue', () => {
    it('is in the same project as its parent', async () => {
      const parent = await createIssue(database.db);
      const child = await createIssue(database.db, { parentId: parent.id });
      expect(child.projectId).toBe(parent.projectId);
      const { id: otherProjectId } = await createProject(database.db);
      await expectViolation(
        createIssue(database.db, { parentId: parent.id, projectId: otherProjectId }),
        FOREIGN_KEY,
        'issue_parent_fk',
      );
    });

    it('stops its parent from moving away until the parent link is cleared', async () => {
      const parent = await createIssue(database.db);
      const child = await createIssue(database.db, { parentId: parent.id });
      const { id: otherProjectId } = await createProject(database.db);
      await expectViolation(move(parent.id, otherProjectId), FOREIGN_KEY, 'issue_parent_fk');
      await database.db.update(issue).set({ parentId: null }).where(eq(issue.id, child.id));
      await move(parent.id, otherProjectId);
    });
  });

  describe('label', () => {
    it('has a name that is unique in its workspace, whatever the case', async () => {
      const { workspaceId } = await createLabel(database.db, { name: 'Bug' });
      for (const name of ['Bug', 'bUG']) {
        await expectViolation(
          createLabel(database.db, { workspaceId, name }),
          UNIQUE,
          'label_workspace_id_lower_name_unique',
        );
      }
      expect((await createLabel(database.db, { name: 'Bug' })).name).toBe('Bug');
    });

    it('has a name of 1 to 80 characters and one of the five colors', async () => {
      for (const color of labelColorSchema.options) await createLabel(database.db, { color });
      for (const name of ['', '  ', 'a'.repeat(81)]) {
        await expectViolation(createLabel(database.db, { name }), CHECK, 'label_name_check');
      }
      await expectViolation(createLabel(database.db, { color: 'pink' as 'red' }), CHECK, 'label_color_check');
    });

    it('is on an issue once', async () => {
      const { issueId, labelId } = await createIssueLabel(database.db);
      await expectViolation(
        createIssueLabel(database.db, { issueId, labelId }),
        UNIQUE,
        'issue_label_issue_id_label_id_unique',
      );
    });

    it('takes its issue labels with it when deleted (cascade)', async () => {
      const gone = await createIssueLabel(database.db);
      const kept = await createIssueLabel(database.db, { issueId: gone.issueId });
      await database.db.delete(label).where(eq(label.id, gone.labelId));
      const left = await database.db.select().from(issueLabel).where(eq(issueLabel.issueId, gone.issueId));
      expect(left).toEqual([kept]);
    });
  });

  describe('comment', () => {
    it('is not empty and at most 100,000 characters, and is stored as written', async () => {
      const body = '    indented code\n';
      expect((await createComment(database.db, { body })).body).toBe(body);
      await createComment(database.db, { body: 'a'.repeat(100_000) });
      for (const invalid of ['', ' \t\r\n ', 'a'.repeat(100_001)]) {
        await expectViolation(createComment(database.db, { body: invalid }), CHECK, 'comment_body_check');
      }
    });

    it('is deleted for real, and Activity keeps its ID', async () => {
      const row = await createComment(database.db);
      await database.db.delete(comment).where(eq(comment.id, row.id));
      expect(await database.db.select().from(activityEvent).where(eq(activityEvent.commentId, row.id))).toMatchObject([
        { kind: 'comment_created', issueId: row.issueId },
      ]);
    });
  });

  describe('Activity', () => {
    it('knows the shared kinds, and no others', async () => {
      const { issueId, actorId } = await createActivityEvent(database.db);
      for (const kind of activityEventKindSchema.options) {
        await createActivityEvent(database.db, { issueId, actorId, kind });
      }
      await expectViolation(
        createActivityEvent(database.db, { issueId, actorId, kind: 'archived' as 'moved' }),
        CHECK,
        'activity_event_kind_check',
      );
    });

    it('names the projects of a move apart from the entry, one per side', async () => {
      const from = await createActivityEventRef(database.db);
      const { activityEventId } = from;
      const to = await createActivityEventRef(database.db, { activityEventId, side: 'to' });
      expect(to.projectId).not.toBe(from.projectId);
      const [entry] = await database.db.select().from(activityEvent).where(eq(activityEvent.id, activityEventId));
      expect(entry).toMatchObject({ kind: 'moved', data: {} });

      await expectViolation(
        createActivityEventRef(database.db, { activityEventId, side: 'to' }),
        UNIQUE,
        'activity_event_ref_activity_event_id_side_unique',
      );
      await expectViolation(
        createActivityEventRef(database.db, { side: 'both' as 'to' }),
        CHECK,
        'activity_event_ref_side_check',
      );
    });

    it('keeps its entries and their projects from being deleted', async () => {
      const ref = await createActivityEventRef(database.db);
      await expectViolation(
        database.db.delete(activityEvent).where(eq(activityEvent.id, ref.activityEventId)),
        RESTRICT,
        'activity_event_ref_activity_event_id_activity_event_id_fk',
      );
      await database.db.delete(issueAlias).where(eq(issueAlias.projectId, ref.projectId));
      await expectViolation(
        database.db.delete(project).where(eq(project.id, ref.projectId)),
        RESTRICT,
        'activity_event_ref_project_id_project_id_fk',
      );
      expect(await database.db.select().from(activityEventRef).where(eq(activityEventRef.id, ref.id))).toHaveLength(1);
    });
  });

  describe('assignment marker', () => {
    it('is written with an assigned issue, unseen unless people assign themselves', async () => {
      const markerOf = async (issueId: string) =>
        (await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, issueId)))[0];
      const assigneeId = (await createUser(database.db)).id;
      const forOther = await createIssue(database.db, { assigneeId });
      expect(await markerOf(forOther.id)).toMatchObject({ userId: assigneeId, assignmentSeenAt: null });
      const forSelf = await createIssue(database.db, { assigneeId, creatorId: assigneeId });
      const marker = await markerOf(forSelf.id);
      expect(marker?.assignmentSeenAt).toEqual(marker?.assignedAt);
    });

    it('is one per issue', async () => {
      const { issueId } = await createAssignmentMarker(database.db);
      await expectViolation(
        createAssignmentMarker(database.db, { issueId }),
        UNIQUE,
        'assignment_marker_issue_id_unique',
      );
    });
  });

  describe('deleting', () => {
    it('refuses to delete an issue that has history', async () => {
      const { id } = await createIssue(database.db);
      await expectViolation(database.db.delete(issue).where(eq(issue.id, id)), RESTRICT);
    });

    it('keeps people who created, were assigned, commented or acted', async () => {
      const creatorId = (await createUser(database.db)).id;
      const assigneeId = (await createUser(database.db)).id;
      const authorId = (await createUser(database.db)).id;
      const actorId = (await createUser(database.db)).id;
      const markedId = (await createUser(database.db)).id;
      await createIssue(database.db, { creatorId });
      const assigned = await createIssue(database.db, { assigneeId });
      await database.db.delete(assignmentMarker).where(eq(assignmentMarker.issueId, assigned.id));
      await createComment(database.db, { authorId });
      await createActivityEvent(database.db, { actorId });
      const marked = await createAssignmentMarker(database.db, { userId: markedId });
      await database.db.update(issue).set({ assigneeId: null }).where(eq(issue.id, marked.issueId));

      const refused = async (userId: string) =>
        expectViolation(database.db.delete(user).where(eq(user.id, userId)), RESTRICT);
      for (const userId of [creatorId, assigneeId, authorId, actorId, markedId]) await refused(userId);
    });

    it('keeps a workspace with labels', async () => {
      const { id: workspaceId } = await createWorkspace(database.db);
      await createLabel(database.db, { workspaceId });
      await expectViolation(
        database.db.execute(sql`delete from workspace where id = ${workspaceId}`),
        RESTRICT,
        'label_workspace_id_workspace_id_fk',
      );
    });
  });
});
