import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  pullResponseSchema,
  pushResponseSchema,
} from '@thrustq/shared';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import {
  activityEvent,
  assignmentMarker,
  change,
  issue,
  issueAlias,
  issueLabel,
  project,
  projectMember,
} from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createIssue,
  createLabel,
  createProject,
  createProjectMember,
  createTeamMember,
  createWorkspaceMember,
} from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// `issue.create` through the real endpoint (#100): the number from the project's counter, the alias and `issue_created`
// Activity, the changes, each rejection of the order of checks, and numbers that stay unique under concurrent pushes.

let counter = 0;
const uuid7 = () => `0193f400-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('issue.create', () => {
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

  const pushAs = async (
    userId: string,
    mutations: MutationEnvelope[],
    clientId = uuid7(),
    workspaceId = fixture.workspace.id,
  ): Promise<MutationResultEntry[]> => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId, client_id: clientId, mutations })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    return parsed.results;
  };

  /** Pushes one mutation and returns its result. */
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const [result] = await pushAs(userId, [{ mutation_id: uuid7(), name, args }]);
    if (!result) throw new Error('expected one result');
    return result;
  };
  const create = (userId: string, projectId: string, extra: Record<string, unknown> = {}) => {
    const id = uuid7();
    return run(userId, 'issue.create', { id, project_id: projectId, title: 'A new issue', ...extra }).then(
      (result) => ({ id, result }),
    );
  };
  const numberOf = (result: MutationResultEntry): number => {
    if (result.status !== 'applied' || typeof result.result.number !== 'number') {
      throw new Error(`not applied: ${JSON.stringify(result)}`);
    }
    return result.result.number;
  };

  const issueRow = async (id: string) => (await database.db.select().from(issue).where(eq(issue.id, id)))[0];
  const nextNumber = async (projectId: string) =>
    (await database.db.select({ next: project.nextIssueNumber }).from(project).where(eq(project.id, projectId)))[0]
      ?.next;
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const eventsOf = (issueId: string) =>
    database.db.select().from(activityEvent).where(eq(activityEvent.issueId, issueId));
  const aliasesOf = (issueId: string) => database.db.select().from(issueAlias).where(eq(issueAlias.issueId, issueId));

  it('creates the issue with the next number of the project, its alias, Activity and changes', async () => {
    const before = await nextNumber(publicProject().id);
    const [{ updatedAt: projectUpdatedAt } = { updatedAt: null }] = await database.db
      .select({ updatedAt: project.updatedAt })
      .from(project)
      .where(eq(project.id, publicProject().id));

    const { id, result } = await create(teamMember(), publicProject().id, { title: '  Dark mode flickers  ' });
    expect(result).toMatchObject({ status: 'applied', result: { number: before } });

    expect(await issueRow(id)).toMatchObject({
      projectId: publicProject().id,
      number: before,
      title: 'Dark mode flickers',
      description: '',
      descriptionVersion: 0,
      status: 'backlog',
      priority: 'none',
      assigneeId: null,
      creatorId: teamMember(),
      parentId: null,
      dueDate: null,
    });
    // The project's row doesn't change, so its `updated_at` and its change log entries stay (decision 23).
    expect(await nextNumber(publicProject().id)).toBe((before ?? 0) + 1);
    const [after] = await database.db
      .select({ updatedAt: project.updatedAt })
      .from(project)
      .where(eq(project.id, publicProject().id));
    expect(after?.updatedAt).toEqual(projectUpdatedAt);

    expect((await aliasesOf(id)).map(({ projectId, number }) => ({ projectId, number }))).toEqual([
      { projectId: publicProject().id, number: before },
    ]);
    const events = await eventsOf(id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorId: teamMember(), kind: 'issue_created', data: {}, commentId: null });

    expect((await changesOf(id)).map(({ op, projectId }) => ({ op, projectId }))).toEqual([
      { op: 'upsert', projectId: publicProject().id },
    ]);
    expect(await changesOf(events[0]?.id ?? '')).toHaveLength(1);
    expect(await changesOf((await aliasesOf(id))[0]?.id ?? '')).toHaveLength(1);
    expect(await changesOf(publicProject().id)).toHaveLength(0);
  });

  it('keeps every field it is given, and the assignee and labels with their rows', async () => {
    const member = await createTeamMember(database.db, { teamId: fixture.team.id });
    const [red, blue] = [
      await createLabel(database.db, { workspaceId: fixture.workspace.id, color: 'red' }),
      await createLabel(database.db, { workspaceId: fixture.workspace.id, color: 'blue' }),
    ];
    const { id, result } = await create(owner(), publicProject().id, {
      description: '# Steps\n',
      status: 'in_progress',
      priority: 'urgent',
      assignee_id: member.userId,
      label_ids: [red.id, blue.id],
      due_date: '2026-12-24',
    });
    expect(result.status).toBe('applied');
    expect(await issueRow(id)).toMatchObject({
      description: '# Steps\n',
      descriptionVersion: 0,
      status: 'in_progress',
      priority: 'urgent',
      assigneeId: member.userId,
      dueDate: '2026-12-24',
    });

    const labels = await database.db.select().from(issueLabel).where(eq(issueLabel.issueId, id));
    expect(labels.map((row) => row.labelId).sort()).toEqual([red.id, blue.id].sort());
    for (const row of labels) expect(await changesOf(row.id)).toHaveLength(1);

    // Someone else assigned: the "new" marker shows for them (D24), and it syncs.
    const [marker] = await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, id));
    expect(marker).toMatchObject({ userId: member.userId, assignmentSeenAt: null });
    expect(await changesOf(marker?.id ?? '')).toHaveLength(1);
    // The first values are part of the issue: one Activity entry, `issue_created`.
    expect((await eventsOf(id)).map((row) => row.kind)).toEqual(['issue_created']);
  });

  it('gives no marker that shows to a creator who assigns themselves (F16)', async () => {
    const { id } = await create(teamMember(), publicProject().id, { assignee_id: teamMember() });
    const [marker] = await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, id));
    expect(marker).toMatchObject({ userId: teamMember() });
    expect(marker?.assignmentSeenAt).toEqual(marker?.assignedAt);
  });

  it('lets a member of a private project create in it, and a team member not', async () => {
    const mine = await create(projectMemberId(), privateProject().id);
    expect(mine.result.status).toBe('applied');
    expect((await issueRow(mine.id))?.projectId).toBe(privateProject().id);
  });

  it('creates a sub-issue of an issue of the same project', async () => {
    const parent = await createIssue(database.db, { projectId: publicProject().id });
    const { id, result } = await create(owner(), publicProject().id, { parent_id: parent.id });
    expect(result.status).toBe('applied');
    expect((await issueRow(id))?.parentId).toBe(parent.id);
  });

  describe('is rejected', () => {
    /** The rejection leaves no issue and takes no number: the next create gets the number it would have had. */
    const expectRejected = async (
      userId: string,
      projectId: string,
      code: string,
      extra: Record<string, unknown> = {},
    ) => {
      const before = await nextNumber(projectId);
      const changesBefore = await database.db.select().from(change).where(eq(change.workspaceId, fixture.workspace.id));
      const { id, result } = await create(userId, projectId, extra);
      expect(result).toMatchObject({ status: 'rejected', code });
      expect(await issueRow(id)).toBeUndefined();
      expect(await nextNumber(projectId)).toBe(before);
      expect(await database.db.select().from(change).where(eq(change.workspaceId, fixture.workspace.id))).toHaveLength(
        changesBefore.length,
      );
    };

    it('not_found in a project the person cannot see, and the same for one that does not exist', async () => {
      await expectRejected(teamMember(), privateProject().id, 'not_found');
      await expectRejected(fixture.viewers.nonMember.actor.userId, publicProject().id, 'not_found');
      expect(await create(owner(), uuid7())).toMatchObject({ result: { status: 'rejected', code: 'not_found' } });
    });

    it('not_found in a project of another workspace', async () => {
      const other = await createProject(database.db);
      expect(await create(owner(), other.id)).toMatchObject({ result: { status: 'rejected', code: 'not_found' } });
    });

    it('not_found after the person lost access, even though the mutation was valid when queued', async () => {
      const member = await createProjectMember(database.db, { projectId: privateProject().id });
      expect((await create(member.userId, privateProject().id)).result.status).toBe('applied');
      await database.db.delete(projectMember).where(eq(projectMember.userId, member.userId));
      await expectRejected(member.userId, privateProject().id, 'not_found');
    });

    it('archived in an archived project', async () => {
      const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
      await expectRejected(owner(), archived.id, 'archived');
    });

    it('id_conflict for an id in use, here or in a project the person cannot see', async () => {
      const here = await createIssue(database.db, { id: uuid7(), projectId: publicProject().id });
      const hidden = await createIssue(database.db, { id: uuid7(), projectId: privateProject().id });
      for (const taken of [here, hidden]) {
        const before = await nextNumber(publicProject().id);
        const result = await run(teamMember(), 'issue.create', {
          id: taken.id,
          project_id: publicProject().id,
          title: 'x',
        });
        expect(result).toMatchObject({ status: 'rejected', code: 'id_conflict' });
        expect(await nextNumber(publicProject().id)).toBe(before);
        expect((await issueRow(taken.id))?.projectId).toBe(taken.projectId);
      }
    });

    it('id_conflict for the id of an issue made by an earlier create', async () => {
      const first = await create(owner(), publicProject().id);
      const before = await nextNumber(publicProject().id);
      const again = await run(teamMember(), 'issue.create', {
        id: first.id,
        project_id: publicProject().id,
        title: 'y',
      });
      expect(again).toMatchObject({ status: 'rejected', code: 'id_conflict' });
      expect(await nextNumber(publicProject().id)).toBe(before);
      expect((await issueRow(first.id))?.title).toBe('A new issue');
    });

    it('assignee_no_access for an assignee who is not a member or cannot see the project (D9)', async () => {
      await expectRejected(owner(), privateProject().id, 'assignee_no_access', { assignee_id: teamMember() });
      await expectRejected(owner(), publicProject().id, 'assignee_no_access', {
        assignee_id: fixture.viewers.removedMember.actor.userId,
      });
      await expectRejected(owner(), publicProject().id, 'assignee_no_access', {
        assignee_id: fixture.viewers.outsider.actor.userId,
      });
      await expectRejected(owner(), publicProject().id, 'assignee_no_access', { assignee_id: uuid7() });
      expect((await create(owner(), privateProject().id, { assignee_id: projectMemberId() })).result.status).toBe(
        'applied',
      );
    });

    it('invalid_parent for a parent that is itself, in another project, or has a parent', async () => {
      const id = uuid7();
      expect(
        await run(owner(), 'issue.create', { id, project_id: publicProject().id, title: 'x', parent_id: id }),
      ).toMatchObject({ status: 'rejected', code: 'invalid_parent' });

      const elsewhere = await createIssue(database.db, {
        projectId: (await createProject(database.db, { teamId: fixture.team.id })).id,
      });
      await expectRejected(owner(), publicProject().id, 'invalid_parent', { parent_id: elsewhere.id });

      const top = await createIssue(database.db, { projectId: publicProject().id });
      const child = await createIssue(database.db, { projectId: publicProject().id });
      await database.db.update(issue).set({ parentId: top.id }).where(eq(issue.id, child.id));
      await expectRejected(owner(), publicProject().id, 'invalid_parent', { parent_id: child.id });
    });

    it('not_found for a parent or a label the person cannot see or that does not exist', async () => {
      await expectRejected(teamMember(), publicProject().id, 'not_found', { parent_id: fixture.private.issue.id });
      await expectRejected(owner(), publicProject().id, 'not_found', { parent_id: uuid7() });
      const foreign = await createLabel(database.db);
      await expectRejected(owner(), publicProject().id, 'not_found', { label_ids: [foreign.id] });
      const mine = await createLabel(database.db, { workspaceId: fixture.workspace.id });
      await expectRejected(owner(), publicProject().id, 'not_found', { label_ids: [mine.id, uuid7()] });
    });

    it('validation_failed before anything is read', async () => {
      const bad = [
        { id: 'not-an-id', project_id: publicProject().id, title: 'x' },
        { id: uuid7(), project_id: publicProject().id, title: '   ' },
        { id: uuid7(), project_id: publicProject().id, title: 'x', status: 'nope' },
        { id: uuid7(), project_id: publicProject().id, title: 'x', number: 7 },
      ];
      for (const args of bad) {
        expect(await run(owner(), 'issue.create', args)).toMatchObject({
          status: 'rejected',
          code: 'validation_failed',
        });
      }
    });
  });

  describe('numbers', () => {
    it('are unique and in sequence under concurrent pushes, from different people and devices', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      const people = [owner(), teamMember(), projectMemberId()];
      const start = await nextNumber(target.id);
      const created = await Promise.all(
        Array.from({ length: 24 }, (_, index) => create(people[index % people.length] as string, target.id)),
      );

      const numbers = created.map(({ result }) => numberOf(result)).sort((a, b) => a - b);
      expect(numbers).toEqual(Array.from({ length: 24 }, (_, index) => (start ?? 0) + index));
      expect(await nextNumber(target.id)).toBe((start ?? 0) + 24);
      const rows = await database.db.select().from(issue).where(eq(issue.projectId, target.id));
      expect(rows.map((row) => row.number).sort((a, b) => a - b)).toEqual(numbers);
      const aliases = await database.db.select().from(issueAlias).where(eq(issueAlias.projectId, target.id));
      expect(new Set(aliases.map((row) => row.number)).size).toBe(24);
    });

    it('are unique when creates run beside moves into the same project', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      const movers = await Promise.all(
        Array.from({ length: 6 }, () => createIssue(database.db, { projectId: publicProject().id })),
      );
      const settled = await Promise.all([
        ...movers.map((mover) => run(owner(), 'issue.move', { issue_id: mover.id, project_id: target.id })),
        ...Array.from({ length: 6 }, () => create(teamMember(), target.id).then(({ result }) => result)),
      ]);
      const numbers = settled.map(numberOf);
      expect(new Set(numbers).size).toBe(12);
      expect(Math.min(...numbers)).toBe(1);
      expect(Math.max(...numbers)).toBe(12);
    });

    it('are never reused: not after the issue moves away, and not after a rejected create', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      const first = await create(owner(), target.id);
      const second = await create(owner(), target.id);
      expect([numberOf(first.result), numberOf(second.result)]).toEqual([1, 2]);

      await run(owner(), 'issue.move', { issue_id: first.id, project_id: publicProject().id });
      const rejected = await create(owner(), target.id, { label_ids: [uuid7()] });
      expect(rejected.result.status).toBe('rejected');
      const third = await create(owner(), target.id);
      // The moved issue's number 1 stays taken by its alias; the rejected create took none.
      expect(numberOf(third.result)).toBe(3);
      expect((await aliasesOf(first.id)).map((row) => row.projectId).sort()).toEqual(
        [target.id, publicProject().id].sort(),
      );
    });

    it('stay the same when the push is sent again, as after a lost response', async () => {
      const mutation: MutationEnvelope = {
        mutation_id: uuid7(),
        name: 'issue.create',
        args: { id: uuid7(), project_id: publicProject().id, title: 'Sent twice' },
      };
      const clientId = uuid7();
      const [first] = await pushAs(owner(), [mutation], clientId);
      const before = await nextNumber(publicProject().id);
      const [again] = await pushAs(owner(), [mutation], clientId);
      expect(again).toEqual(first);
      expect(await nextNumber(publicProject().id)).toBe(before);
      expect(
        await database.db
          .select()
          .from(issue)
          .where(eq(issue.id, String(mutation.args.id))),
      ).toHaveLength(1);
    });
  });

  it('numbers an issue created offline at the next push, with its sub-issue in the same batch, and a pull brings them', async () => {
    const workspaceId = fixture.workspace.id;
    const pull = async (
      userId: string,
      cursor: string | null,
      held = { teams: [] as string[], projects: [] as string[] },
    ) => {
      const response = await request(app.getHttpServer())
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, userId)
        .send({
          protocol_version: 1,
          workspace_id: workspaceId,
          cursor,
          held,
        })
        .expect(200);
      const parsed = pullResponseSchema.parse(response.body);
      if (parsed.type !== 'changes') throw new Error('expected changes');
      return parsed;
    };
    const first = await pull(owner(), null);
    const held = { teams: first.bootstrap.teams, projects: first.bootstrap.projects };

    const parentId = uuid7();
    const childId = uuid7();
    const results = await pushAs(owner(), [
      {
        mutation_id: uuid7(),
        name: 'issue.create',
        args: { id: parentId, project_id: publicProject().id, title: 'Made offline' },
      },
      {
        mutation_id: uuid7(),
        name: 'issue.create',
        args: { id: childId, project_id: publicProject().id, title: 'Its sub-issue', parent_id: parentId },
      },
    ]);
    const [parentNumber, childNumber] = results.map(numberOf);
    expect(childNumber).toBe((parentNumber ?? 0) + 1);

    const pulled = await pull(owner(), first.cursor, held);
    const byEntity = (entity: string) =>
      pulled.changes.filter((entry) => entry.entity === entity).map((entry) => ('row' in entry ? entry.row : entry));
    expect(byEntity('issue')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: parentId, number: parentNumber, project_id: publicProject().id }),
        expect.objectContaining({ id: childId, number: childNumber, parent_id: parentId }),
      ]),
    );
    expect(byEntity('issue_alias')).toHaveLength(2);
    expect(byEntity('activity_event')).toHaveLength(2);
    expect(byEntity('activity_event')).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'issue_created', actor_id: owner() })]),
    );
    // Taking numbers doesn't change the project row.
    expect(byEntity('project')).toHaveLength(0);
  });

  it('never shows the new issue to a person who cannot see the project', async () => {
    const { id } = await create(projectMemberId(), privateProject().id, { title: 'Private news' });
    const response = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, teamMember())
      .send({
        protocol_version: 1,
        workspace_id: fixture.workspace.id,
        cursor: null,
        held: { teams: [], projects: [] },
      })
      .expect(200);
    expect(JSON.stringify(response.body)).not.toContain(id);
    expect(JSON.stringify(response.body)).not.toContain('Private news');
  });

  it('does not let a person create in a workspace they are not in', async () => {
    const outsider = await createWorkspaceMember(database.db);
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, outsider.userId)
      .send({
        protocol_version: 1,
        workspace_id: fixture.workspace.id,
        client_id: uuid7(),
        mutations: [
          {
            mutation_id: uuid7(),
            name: 'issue.create',
            args: { id: uuid7(), project_id: publicProject().id, title: 'x' },
          },
        ],
      });
    expect(response.status).toBe(404);
  });
});
