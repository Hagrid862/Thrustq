import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationEnvelope, type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { and, asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, assignmentMarker, change, issue } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue, createProject, createProjectMember, createWorkspaceMember } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// The field mutations of an issue (#101) through the real endpoint: `issue.set_description` (the one that detects a
// conflict), `set_priority`, `set_assignee` (with the "new" marker) and `set_due_date`, plus the property that makes
// them useful: two people changing different fields of one issue both win. `set_title` and `set_status` are covered
// in `mutations.spec.ts`; the checks they share (visible, archived) are repeated here for each new mutation.

let counter = 0;
const uuid7 = () => `0193f500-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('issue field mutations', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    fixture = await createLeakFixture(database.db);
  });

  afterAll(() => app?.close());

  const owner = () => fixture.viewers.owner.actor.userId;
  const teamMember = () => fixture.viewers.teamMember.actor.userId;
  const projectMemberId = () => fixture.viewers.projectMember.actor.userId;
  const publicProject = () => fixture.public.project;
  const privateProject = () => fixture.private.project;

  /** Pushes one mutation and returns its result. */
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const mutation: MutationEnvelope = { mutation_id: uuid7(), name, args };
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: fixture.workspace.id, client_id: uuid7(), mutations: [mutation] })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };

  const issueRow = async (id: string) => (await database.db.select().from(issue).where(eq(issue.id, id)))[0];
  const eventsOf = (issueId: string, kind: typeof activityEvent.$inferSelect.kind) =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, kind)));
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const markersOf = (issueId: string) =>
    database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, issueId));
  const newIssue = (overrides: Parameters<typeof createIssue>[1] = {}) =>
    createIssue(database.db, { projectId: publicProject().id, ...overrides });
  /** An issue in an archived project, and an issue in the private project the team member can't see. */
  const archivedIssue = async () =>
    createIssue(database.db, {
      projectId: (await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() })).id,
    });
  const hiddenIssue = () => newIssue({ projectId: privateProject().id });

  describe('issue.set_description', () => {
    const set = (userId: string, issueId: string, description: string, base: number) =>
      run(userId, 'issue.set_description', { issue_id: issueId, description, base_version: base });

    it('writes the text on the current version, bumps the version, and answers the new one', async () => {
      const target = await newIssue({ description: 'Old' });
      expect(await set(teamMember(), target.id, 'New text', 0)).toMatchObject({
        status: 'applied',
        result: { description_version: 1 },
      });
      expect(await issueRow(target.id)).toMatchObject({ description: 'New text', descriptionVersion: 1 });
      // The Activity entry holds the version, never the text.
      const [event] = await eventsOf(target.id, 'description_changed');
      expect(event).toMatchObject({ actorId: teamMember(), data: { version: 1 } });
      expect(JSON.stringify(event?.data)).not.toContain('New text');
      expect((await changesOf(target.id)).map((row) => row.op)).toEqual(['upsert']);
      expect(await changesOf(event?.id ?? '')).toHaveLength(1);

      // The next edit carries the version it got.
      expect(await set(teamMember(), target.id, 'Newer', 1)).toMatchObject({
        status: 'applied',
        result: { description_version: 2 },
      });
      expect(await eventsOf(target.id, 'description_changed')).toHaveLength(2);
    });

    it('rejects a stale version with description_conflict and the current version, and writes nothing', async () => {
      const target = await newIssue({ description: 'Original' });
      // Ana and Ben both loaded version 0. Ben saves first.
      expect(await set(owner(), target.id, 'Ben was here', 0)).toMatchObject({ status: 'applied' });
      const before = await changesOf(target.id);

      const result = await set(teamMember(), target.id, 'Ana was here', 0);
      expect(result).toMatchObject({
        status: 'rejected',
        code: 'description_conflict',
        details: { current_version: 1 },
      });
      // Nothing is overwritten: not the text, not the version, no Activity, no change.
      expect(await issueRow(target.id)).toMatchObject({ description: 'Ben was here', descriptionVersion: 1 });
      expect(await eventsOf(target.id, 'description_changed')).toHaveLength(1);
      expect(await changesOf(target.id)).toHaveLength(before.length);

      // "Use mine": the same text again with the new base version.
      expect(await set(teamMember(), target.id, 'Ana was here', 1)).toMatchObject({
        status: 'applied',
        result: { description_version: 2 },
      });
      expect((await issueRow(target.id))?.description).toBe('Ana was here');
    });

    it('rejects a version from the future, and a stale one even when its text equals the current text', async () => {
      const target = await newIssue({ description: 'Same' });
      expect(await set(owner(), target.id, 'Same', 3)).toMatchObject({
        status: 'rejected',
        code: 'description_conflict',
        details: { current_version: 0 },
      });
      expect(await set(owner(), target.id, 'Edited', 0)).toMatchObject({ status: 'applied' });
      expect(await set(owner(), target.id, 'Edited', 0)).toMatchObject({
        status: 'rejected',
        code: 'description_conflict',
        details: { current_version: 1 },
      });
    });

    it('is a no-op for the text it already has on the current version: no version, Activity or change', async () => {
      const target = await newIssue({ description: 'Unchanged' });
      expect(await set(owner(), target.id, 'Unchanged', 0)).toMatchObject({
        status: 'applied',
        result: { description_version: 0 },
      });
      expect(await issueRow(target.id)).toMatchObject({ descriptionVersion: 0 });
      expect(await eventsOf(target.id, 'description_changed')).toHaveLength(0);
      expect(await changesOf(target.id)).toHaveLength(0);
    });

    it('lets only one of two writes on the same version win when they arrive together', async () => {
      const target = await newIssue({ description: 'Start' });
      const results = await Promise.all([
        set(owner(), target.id, 'From the owner', 0),
        set(teamMember(), target.id, 'From the member', 0),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual(['applied', 'rejected']);
      const loser = results.find((result) => result.status === 'rejected');
      expect(loser).toMatchObject({ code: 'description_conflict', details: { current_version: 1 } });
      const winner = results.findIndex((result) => result.status === 'applied');
      expect((await issueRow(target.id))?.description).toBe(winner === 0 ? 'From the owner' : 'From the member');
      expect(await eventsOf(target.id, 'description_changed')).toHaveLength(1);
    });

    it('is not_found for an issue the person cannot see, and archived in an archived project', async () => {
      const hidden = await hiddenIssue();
      const frozen = await archivedIssue();
      expect(await set(teamMember(), hidden.id, 'x', 0)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await set(owner(), frozen.id, 'x', 0)).toMatchObject({ status: 'rejected', code: 'archived' });
      // A stale version on a hidden issue says nothing about its version.
      expect(await set(teamMember(), hidden.id, 'x', 9)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect((await issueRow(hidden.id))?.descriptionVersion).toBe(0);
      expect((await issueRow(frozen.id))?.descriptionVersion).toBe(0);
    });

    it('rejects arguments that do not match the schema before it looks at anything', async () => {
      const target = await newIssue();
      expect(await run(owner(), 'issue.set_description', { issue_id: target.id, description: 'x' })).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
      expect(
        await run(owner(), 'issue.set_description', { issue_id: target.id, description: 'x', base_version: -1 }),
      ).toMatchObject({ status: 'rejected', code: 'validation_failed' });
    });
  });

  describe('issue.set_priority', () => {
    const set = (userId: string, issueId: string, priority: string) =>
      run(userId, 'issue.set_priority', { issue_id: issueId, priority });

    it('sets the priority with its Activity and changes; the same priority again is a no-op', async () => {
      const target = await newIssue({ priority: 'low' });
      expect(await set(teamMember(), target.id, 'urgent')).toMatchObject({ status: 'applied', result: {} });
      expect((await issueRow(target.id))?.priority).toBe('urgent');
      const [event] = await eventsOf(target.id, 'priority_changed');
      expect(event).toMatchObject({ actorId: teamMember(), data: { from: 'low', to: 'urgent' } });
      expect((await changesOf(target.id)).map((row) => row.op)).toEqual(['upsert']);
      expect(await changesOf(event?.id ?? '')).toHaveLength(1);

      expect(await set(teamMember(), target.id, 'urgent')).toMatchObject({ status: 'applied', result: {} });
      expect(await eventsOf(target.id, 'priority_changed')).toHaveLength(1);
      expect(await changesOf(target.id)).toHaveLength(1);
    });

    it('is not_found for an issue the person cannot see, and archived in an archived project', async () => {
      const hidden = await hiddenIssue();
      const frozen = await archivedIssue();
      expect(await set(teamMember(), hidden.id, 'high')).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await set(owner(), frozen.id, 'high')).toMatchObject({ status: 'rejected', code: 'archived' });
      expect((await issueRow(hidden.id))?.priority).toBe('none');
      expect((await issueRow(frozen.id))?.priority).toBe('none');
    });

    it('rejects a priority that is not one of the five', async () => {
      const target = await newIssue();
      expect(await set(owner(), target.id, 'critical')).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
    });
  });

  describe('issue.set_due_date', () => {
    const set = (userId: string, issueId: string, dueDate: string | null) =>
      run(userId, 'issue.set_due_date', { issue_id: issueId, due_date: dueDate });

    it('sets and clears the due date with its Activity and changes; the same value is a no-op', async () => {
      const target = await newIssue();
      expect(await set(teamMember(), target.id, '2027-01-15')).toMatchObject({ status: 'applied', result: {} });
      expect((await issueRow(target.id))?.dueDate).toBe('2027-01-15');
      expect(await set(teamMember(), target.id, null)).toMatchObject({ status: 'applied', result: {} });
      expect((await issueRow(target.id))?.dueDate).toBeNull();
      const events = await eventsOf(target.id, 'due_date_changed');
      expect(events.map((event) => event.data)).toEqual(
        expect.arrayContaining([
          { from: null, to: '2027-01-15' },
          { from: '2027-01-15', to: null },
        ]),
      );
      expect(events).toHaveLength(2);
      expect(events.every((event) => event.actorId === teamMember())).toBe(true);
      expect(await changesOf(target.id)).toHaveLength(2);

      // Clearing a date that is not set, and setting the same one twice, change nothing.
      expect(await set(teamMember(), target.id, null)).toMatchObject({ status: 'applied', result: {} });
      expect(await eventsOf(target.id, 'due_date_changed')).toHaveLength(2);
      expect(await changesOf(target.id)).toHaveLength(2);
    });

    it('is not_found for an issue the person cannot see, and archived in an archived project', async () => {
      const hidden = await hiddenIssue();
      const frozen = await archivedIssue();
      expect(await set(teamMember(), hidden.id, '2027-01-15')).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await set(owner(), frozen.id, '2027-01-15')).toMatchObject({ status: 'rejected', code: 'archived' });
      expect((await issueRow(hidden.id))?.dueDate).toBeNull();
    });

    it('rejects a date that is not a calendar date', async () => {
      const target = await newIssue();
      expect(await set(owner(), target.id, '2027-02-30')).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
    });
  });

  describe('issue.set_assignee', () => {
    const set = (userId: string, issueId: string, assigneeId: string | null) =>
      run(userId, 'issue.set_assignee', { issue_id: issueId, assignee_id: assigneeId });

    it('assigns someone else with a "new" marker, an assignee_changed entry and the changes', async () => {
      const target = await newIssue();
      expect(await set(owner(), target.id, teamMember())).toMatchObject({ status: 'applied', result: {} });
      expect((await issueRow(target.id))?.assigneeId).toBe(teamMember());
      const [marker] = await markersOf(target.id);
      expect(marker).toMatchObject({ userId: teamMember(), assignmentSeenAt: null });
      const [event] = await eventsOf(target.id, 'assignee_changed');
      expect(event).toMatchObject({ actorId: owner(), data: { from: null, to: teamMember(), reason: null } });
      expect((await changesOf(target.id)).map((row) => row.op)).toEqual(['upsert']);
      // The marker is the assignee's: its change names them.
      expect((await changesOf(marker?.id ?? '')).map(({ op, userId }) => ({ op, userId }))).toEqual([
        { op: 'upsert', userId: teamMember() },
      ]);
      expect(await changesOf(event?.id ?? '')).toHaveLength(1);
    });

    it('gives no marker that shows to someone who assigns themselves (F16)', async () => {
      const target = await newIssue();
      expect(await set(teamMember(), target.id, teamMember())).toMatchObject({ status: 'applied' });
      const [marker] = await markersOf(target.id);
      expect(marker).toMatchObject({ userId: teamMember() });
      expect(marker?.assignmentSeenAt).toEqual(marker?.assignedAt);
    });

    it('replaces the marker when the issue is reassigned: a delete for the old assignee, a new row for the new', async () => {
      const target = await newIssue();
      await set(owner(), target.id, teamMember());
      const [first] = await markersOf(target.id);
      expect(await set(owner(), target.id, projectMemberId())).toMatchObject({ status: 'applied' });

      const markers = await markersOf(target.id);
      expect(markers).toHaveLength(1);
      expect(markers[0]).toMatchObject({ userId: projectMemberId(), assignmentSeenAt: null });
      expect(markers[0]?.id).not.toBe(first?.id);
      expect((await changesOf(first?.id ?? '')).map(({ op, userId }) => ({ op, userId }))).toEqual([
        { op: 'upsert', userId: teamMember() },
        { op: 'delete', userId: teamMember() },
      ]);
      expect((await eventsOf(target.id, 'assignee_changed')).map((event) => event.data)).toContainEqual({
        from: teamMember(),
        to: projectMemberId(),
        reason: null,
      });
    });

    it('unassigns with null: the marker is deleted, the entry has no assignee', async () => {
      const target = await newIssue();
      await set(owner(), target.id, teamMember());
      const [marker] = await markersOf(target.id);
      expect(await set(owner(), target.id, null)).toMatchObject({ status: 'applied', result: {} });

      expect((await issueRow(target.id))?.assigneeId).toBeNull();
      expect(await markersOf(target.id)).toHaveLength(0);
      expect((await changesOf(marker?.id ?? '')).map((row) => row.op)).toEqual(['upsert', 'delete']);
      const events = await eventsOf(target.id, 'assignee_changed');
      expect(events.map((event) => event.data)).toContainEqual({ from: teamMember(), to: null, reason: null });
    });

    it('is a no-op for the assignee it already has, and for unassigning an unassigned issue', async () => {
      const target = await newIssue();
      expect(await set(owner(), target.id, null)).toMatchObject({ status: 'applied', result: {} });
      await set(owner(), target.id, teamMember());
      const [marker] = await markersOf(target.id);
      const events = (await eventsOf(target.id, 'assignee_changed')).length;
      const changeCount = (await changesOf(target.id)).length;

      expect(await set(owner(), target.id, teamMember())).toMatchObject({ status: 'applied', result: {} });
      expect(await eventsOf(target.id, 'assignee_changed')).toHaveLength(events);
      expect(await changesOf(target.id)).toHaveLength(changeCount);
      // The marker stays as it was, still showing.
      expect(await markersOf(target.id)).toEqual([marker]);
    });

    it('assignee_no_access when the assignee cannot see the project, is not a member, or is no longer one', async () => {
      const target = await newIssue({ projectId: privateProject().id });
      const rejected = (assigneeId: string) =>
        expect(set(owner(), target.id, assigneeId)).resolves.toMatchObject({
          status: 'rejected',
          code: 'assignee_no_access',
        });
      // In the team, but not in the private project.
      await rejected(teamMember());
      await rejected(fixture.viewers.removedMember.actor.userId);
      await rejected(fixture.viewers.outsider.actor.userId);
      await rejected(uuid7());
      expect((await issueRow(target.id))?.assigneeId).toBeNull();
      expect(await markersOf(target.id)).toHaveLength(0);
      expect(await eventsOf(target.id, 'assignee_changed')).toHaveLength(0);
      expect(await changesOf(target.id)).toHaveLength(0);

      // Someone who sees the project can be assigned, and so can an owner, who sees every project.
      expect(await set(owner(), target.id, projectMemberId())).toMatchObject({ status: 'applied' });
      expect(await set(owner(), target.id, owner())).toMatchObject({ status: 'applied' });
    });

    it('keeps the old assignee when the new one is rejected', async () => {
      const target = await newIssue({ projectId: privateProject().id, assigneeId: projectMemberId() });
      expect(await set(owner(), target.id, teamMember())).toMatchObject({
        status: 'rejected',
        code: 'assignee_no_access',
      });
      expect((await issueRow(target.id))?.assigneeId).toBe(projectMemberId());
      expect(await markersOf(target.id)).toHaveLength(1);
    });

    it('unassigning needs no check of the assignee, so it works for someone who lost access', async () => {
      const target = await newIssue({ projectId: privateProject().id, assigneeId: projectMemberId() });
      expect(await set(owner(), target.id, null)).toMatchObject({ status: 'applied' });
      expect((await issueRow(target.id))?.assigneeId).toBeNull();
    });

    it('is not_found for an issue the person cannot see, and archived in an archived project', async () => {
      const hidden = await hiddenIssue();
      const frozen = await archivedIssue();
      expect(await set(teamMember(), hidden.id, teamMember())).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      expect(await set(owner(), frozen.id, owner())).toMatchObject({ status: 'rejected', code: 'archived' });
      expect((await issueRow(hidden.id))?.assigneeId).toBeNull();
      expect((await issueRow(frozen.id))?.assigneeId).toBeNull();
    });

    it('does not leave someone assigned an issue they lost access to at the same moment (D9)', async () => {
      // Each round: the assignment and the removal run together. Whichever order the server takes, the person ends up
      // either assigned and still seeing the project, or not assigned. Never assigned and unable to see it.
      for (let round = 0; round < 4; round++) {
        const member = await createProjectMember(database.db, { projectId: privateProject().id });
        const target = await newIssue({ projectId: privateProject().id });
        await Promise.all([
          set(owner(), target.id, member.userId),
          run(owner(), 'project_member.remove', { project_id: privateProject().id, user_id: member.userId }),
        ]);
        expect((await issueRow(target.id))?.assigneeId).toBeNull();
        expect(await markersOf(target.id)).toHaveLength(0);
      }
    });

    it('does not leave someone assigned after they left the workspace at the same moment (D9)', async () => {
      const member = await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id });
      await createProjectMember(database.db, { projectId: privateProject().id, userId: member.userId });
      const target = await newIssue({ projectId: privateProject().id });
      const results = await Promise.all([
        set(owner(), target.id, member.userId),
        run(owner(), 'workspace_member.remove', { user_id: member.userId }),
      ]);
      expect(results[1]).toMatchObject({ status: 'applied' });
      expect((await issueRow(target.id))?.assigneeId).toBeNull();
      expect(await markersOf(target.id)).toHaveLength(0);
    });
  });

  describe('concurrent changes to different fields', () => {
    it('both win: each field keeps its own value, and Activity has both', async () => {
      const target = await newIssue({ status: 'todo', priority: 'none', description: 'Start' });
      // Ana sets the status and Ben sets the priority and the due date at the same moment.
      const results = await Promise.all([
        run(teamMember(), 'issue.set_status', { issue_id: target.id, status: 'in_progress' }),
        run(owner(), 'issue.set_priority', { issue_id: target.id, priority: 'high' }),
        run(owner(), 'issue.set_due_date', { issue_id: target.id, due_date: '2027-03-01' }),
        run(owner(), 'issue.set_assignee', { issue_id: target.id, assignee_id: teamMember() }),
        run(teamMember(), 'issue.set_title', { issue_id: target.id, title: 'Renamed' }),
        run(owner(), 'issue.set_description', { issue_id: target.id, description: 'Edited', base_version: 0 }),
      ]);
      expect(results.map((result) => result.status)).toEqual(Array(6).fill('applied'));
      expect(await issueRow(target.id)).toMatchObject({
        status: 'in_progress',
        priority: 'high',
        dueDate: '2027-03-01',
        assigneeId: teamMember(),
        title: 'Renamed',
        description: 'Edited',
        descriptionVersion: 1,
      });
      for (const kind of [
        'status_changed',
        'priority_changed',
        'due_date_changed',
        'assignee_changed',
        'title_changed',
        'description_changed',
      ] as const) {
        expect(await eventsOf(target.id, kind), kind).toHaveLength(1);
      }
    });

    it('a stale description is rejected without touching the other fields changed since', async () => {
      const target = await newIssue({ description: 'Start', priority: 'low' });
      await run(owner(), 'issue.set_priority', { issue_id: target.id, priority: 'urgent' });
      await run(owner(), 'issue.set_description', { issue_id: target.id, description: 'Ben', base_version: 0 });
      const stale = await run(teamMember(), 'issue.set_description', {
        issue_id: target.id,
        description: 'Ana',
        base_version: 0,
      });
      expect(stale).toMatchObject({ status: 'rejected', code: 'description_conflict' });
      expect(await issueRow(target.id)).toMatchObject({ description: 'Ben', priority: 'urgent' });
    });
  });
});
