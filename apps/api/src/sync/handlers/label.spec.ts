import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  pullResponseSchema,
  pushResponseSchema,
} from '@thrustq/shared';
import { and, asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, change, issueLabel, label } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue, createIssueLabel, createLabel, createProject, createWorkspace } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// The label mutations through the real endpoint (#102): `label.create` (online, anyone, unique name per workspace),
// and `issue.add_label` / `issue.remove_label` (offline operations that merge), with their Activity, their changes
// and what a pull brings to whom.

let counter = 0;
const uuid7 = () => `0193f500-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('label mutations', () => {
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
  const nonMember = () => fixture.viewers.nonMember.actor.userId;
  const projectMemberId = () => fixture.viewers.projectMember.actor.userId;
  const workspaceId = () => fixture.workspace.id;

  const pushAs = async (userId: string, mutations: MutationEnvelope[]): Promise<MutationResultEntry[]> => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), client_id: uuid7(), mutations })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    return parsed.results;
  };
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const [result] = await pushAs(userId, [{ mutation_id: uuid7(), name, args }]);
    if (!result) throw new Error('expected one result');
    return result;
  };
  const createLabelAs = (userId: string, name: string, color = 'blue', id = uuid7()) =>
    run(userId, 'label.create', { id, name, color }).then((result) => ({ id, result }));
  const addLabel = (userId: string, issueId: string, labelId: string) =>
    run(userId, 'issue.add_label', { issue_id: issueId, label_id: labelId });
  const removeLabel = (userId: string, issueId: string, labelId: string) =>
    run(userId, 'issue.remove_label', { issue_id: issueId, label_id: labelId });

  /** A pull from `cursor`, returning the changes' rows by entity (with `op`). */
  const pull = async (
    userId: string,
    cursor: string | null,
    held: { teams: string[]; projects: string[] } = { teams: [], projects: [] },
  ) => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), cursor, held })
      .expect(200);
    const parsed = pullResponseSchema.parse(response.body);
    if (parsed.type !== 'changes') throw new Error('expected changes');
    return parsed;
  };
  /** A first sync: where the person is now, so the next pull brings only what changed after it. */
  const baseline = async (userId: string) => {
    const first = await pull(userId, null);
    return { cursor: first.cursor, held: { teams: first.bootstrap.teams, projects: first.bootstrap.projects } };
  };
  const since = (userId: string, from: Awaited<ReturnType<typeof baseline>>) => pull(userId, from.cursor, from.held);
  const upserts = (pulled: Awaited<ReturnType<typeof pull>>, entity: string) =>
    pulled.changes.flatMap((entry) => (entry.entity === entity && 'row' in entry ? [entry.row] : []));

  const labelsOf = (wsId = workspaceId()) => database.db.select().from(label).where(eq(label.workspaceId, wsId));
  const labelIdsOf = async (issueId: string) =>
    (await database.db.select().from(issueLabel).where(eq(issueLabel.issueId, issueId)))
      .map((row) => row.labelId)
      .sort();
  const changesOf = (entityId: string) =>
    database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));
  const eventsOf = (issueId: string) =>
    database.db
      .select()
      .from(activityEvent)
      .where(eq(activityEvent.issueId, issueId))
      .orderBy(asc(activityEvent.createdAt));
  const changeCount = async () =>
    (await database.db.select().from(change).where(eq(change.workspaceId, workspaceId()))).length;
  const newIssue = (projectId = fixture.public.project.id) => createIssue(database.db, { projectId });

  describe('label.create', () => {
    it('is online-only in the registry', async () => {
      const { mutationRegistry } = await import('@thrustq/shared');
      expect(mutationRegistry.get('label.create').online).toBe(true);
    });

    it('creates the label for any member, even one who is in no team, with the name trimmed', async () => {
      for (const [userId, name, color] of [
        [owner(), '  Bug fix ', 'red'],
        [teamMember(), 'Needs design', 'purple'],
        [nonMember(), 'Customer ask', 'green'],
      ] as const) {
        const { id, result } = await createLabelAs(userId, name, color);
        expect(result).toMatchObject({ status: 'applied', result: {} });
        const [row] = await database.db.select().from(label).where(eq(label.id, id));
        expect(row).toMatchObject({ workspaceId: workspaceId(), name: name.trim(), color });
        const [logged] = await changesOf(id);
        expect(logged).toMatchObject({ entity: 'label', op: 'upsert', workspaceId: workspaceId(), projectId: null });
      }
    });

    it('writes no Activity: a label belongs to no issue', async () => {
      const before = await database.db.select().from(activityEvent);
      await createLabelAs(owner(), 'No activity');
      expect(await database.db.select().from(activityEvent)).toHaveLength(before.length);
    });

    it('reaches every current member through the workspace scope, and nobody else', async () => {
      const members = [owner(), teamMember(), projectMemberId(), nonMember()];
      const before = await Promise.all(members.map(baseline));
      const cursor = before[0]?.cursor ?? null;
      const { id } = await createLabelAs(teamMember(), 'Reaches everyone', 'orange');
      for (const [index, viewer] of members.entries()) {
        const pulled = await since(viewer, before[index] as Awaited<ReturnType<typeof baseline>>);
        expect(upserts(pulled, 'label'), viewer).toEqual([
          expect.objectContaining({ id, workspace_id: workspaceId(), name: 'Reaches everyone', color: 'orange' }),
        ]);
      }
      // A first sync brings it too, with no cursor.
      expect(JSON.stringify(await pull(nonMember(), null))).toContain(id);
      const removed = fixture.viewers.removedMember.actor.userId;
      const outsider = fixture.viewers.outsider.actor.userId;
      for (const viewer of [removed, outsider]) {
        const response = await request(app.getHttpServer())
          .post('/api/sync/pull')
          .set(TEST_USER_HEADER, viewer)
          .send({ protocol_version: 1, workspace_id: workspaceId(), cursor, held: { teams: [], projects: [] } });
        expect(response.status, viewer).toBe(404);
        expect(JSON.stringify(response.body)).not.toContain(id);
      }
    });

    it('returns label_name_taken for a name in use, ignoring case, and leaves the label as it is', async () => {
      const first = await createLabelAs(owner(), 'Duplicate me', 'red');
      expect(first.result.status).toBe('applied');
      const written = await changeCount();

      for (const name of ['Duplicate me', 'duplicate ME', '  DUPLICATE me  ']) {
        const { id, result } = await createLabelAs(teamMember(), name, 'green');
        expect(result, name).toMatchObject({ status: 'rejected', code: 'label_name_taken' });
        expect(await database.db.select().from(label).where(eq(label.id, id))).toHaveLength(0);
      }
      expect(await changeCount()).toBe(written);
      const [existing] = await database.db.select().from(label).where(eq(label.id, first.id));
      expect(existing).toMatchObject({ name: 'Duplicate me', color: 'red' });
      expect(
        await labelsOf().then((rows) => rows.filter((row) => row.name.toLowerCase() === 'duplicate me')),
      ).toHaveLength(1);
    });

    it('lets another workspace use the same name', async () => {
      await createLabelAs(owner(), 'Shared name');
      const other = await createWorkspace(database.db);
      const created = await createLabel(database.db, { workspaceId: other.id, name: 'shared name' });
      expect(created.workspaceId).toBe(other.id);
      expect(await labelsOf(other.id)).toHaveLength(1);
    });

    it('returns id_conflict for an id in use, a label of another workspace included', async () => {
      const mine = await createLabelAs(owner(), 'Taken id');
      expect(await createLabelAs(owner(), 'Another name', 'blue', mine.id)).toMatchObject({
        result: { status: 'rejected', code: 'id_conflict' },
      });
      const other = await createLabel(database.db, { id: uuid7() });
      expect(await createLabelAs(owner(), 'Yet another', 'blue', other.id)).toMatchObject({
        result: { status: 'rejected', code: 'id_conflict' },
      });
      expect((await database.db.select().from(label).where(eq(label.id, other.id)))[0]?.workspaceId).not.toBe(
        workspaceId(),
      );
    });

    it('creates one label when two people create the same name at once, and rejects the other', async () => {
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, index) =>
          createLabelAs([owner(), teamMember(), nonMember()][index % 3] as string, 'Race', 'purple'),
        ),
      );
      const statuses = results.map(({ result }) =>
        result.status === 'applied' ? 'applied' : result.status === 'rejected' ? result.code : 'other',
      );
      expect(statuses.filter((status) => status === 'applied')).toHaveLength(1);
      expect(statuses.filter((status) => status === 'label_name_taken')).toHaveLength(5);
      expect(await labelsOf().then((rows) => rows.filter((row) => row.name === 'Race'))).toHaveLength(1);
    });

    it('returns validation_failed for a bad name, color, id or key, before anything is read', async () => {
      const bad = [
        { id: uuid7(), name: '   ', color: 'red' },
        { id: uuid7(), name: 'x'.repeat(81), color: 'red' },
        { id: uuid7(), name: 'Fine', color: 'pink' },
        { id: 'nope', name: 'Fine', color: 'red' },
        { id: uuid7(), name: 'Fine', color: 'red', extra: true },
        { id: uuid7(), color: 'red' },
      ];
      for (const args of bad) {
        expect(await run(owner(), 'label.create', args), JSON.stringify(args)).toMatchObject({
          status: 'rejected',
          code: 'validation_failed',
        });
      }
    });

    it('is not for a person who is not in the workspace', async () => {
      const outsider = fixture.viewers.outsider.actor.userId;
      const response = await request(app.getHttpServer())
        .post('/api/sync/push')
        .set(TEST_USER_HEADER, outsider)
        .send({
          protocol_version: 1,
          workspace_id: workspaceId(),
          client_id: uuid7(),
          mutations: [
            { mutation_id: uuid7(), name: 'label.create', args: { id: uuid7(), name: 'Sneaky', color: 'red' } },
          ],
        });
      expect(response.status).toBe(404);
      expect(await labelsOf().then((rows) => rows.some((row) => row.name === 'Sneaky'))).toBe(false);
    });
  });

  describe('issue.add_label', () => {
    it('adds the label with a label_added entry, and records the changes', async () => {
      const target = await newIssue();
      const { id: labelId } = await createLabelAs(owner(), 'To add');
      const before = await baseline(owner());

      expect(await addLabel(teamMember(), target.id, labelId)).toMatchObject({ status: 'applied', result: {} });
      expect(await labelIdsOf(target.id)).toEqual([labelId]);
      const [event, ...rest] = (await eventsOf(target.id)).filter((row) => row.kind === 'label_added');
      expect(rest).toEqual([]);
      expect(event).toMatchObject({ actorId: teamMember(), data: { label_id: labelId }, commentId: null });

      const [row] = await database.db.select().from(issueLabel).where(eq(issueLabel.issueId, target.id));
      expect(await changesOf(row?.id ?? '')).toEqual([
        expect.objectContaining({ entity: 'issue_label', op: 'upsert', projectId: fixture.public.project.id }),
      ]);
      expect(await changesOf(event?.id ?? '')).toEqual([
        expect.objectContaining({ entity: 'activity_event', op: 'upsert' }),
      ]);

      const pulled = await since(owner(), before);
      expect(upserts(pulled, 'issue_label')).toEqual([
        expect.objectContaining({ id: row?.id, issue_id: target.id, label_id: labelId }),
      ]);
      expect(upserts(pulled, 'activity_event')).toEqual([
        expect.objectContaining({ kind: 'label_added', actor_id: teamMember(), data: { label_id: labelId } }),
      ]);
    });

    it('keeps both when two people add different labels to one issue at once', async () => {
      for (let round = 0; round < 5; round++) {
        const target = await newIssue();
        const [one, two, three] = await Promise.all(
          ['Concurrent one', 'Concurrent two', 'Concurrent three'].map((name) =>
            createLabel(database.db, { workspaceId: workspaceId(), name: `${name} ${round} ${uuid7()}` }),
          ),
        );
        const ids = [one, two, three].map((row) => row?.id ?? '');
        const results = await Promise.all([
          addLabel(owner(), target.id, ids[0] ?? ''),
          addLabel(teamMember(), target.id, ids[1] ?? ''),
          addLabel(projectMemberId(), target.id, ids[2] ?? ''),
        ]);
        expect(results.map((result) => result.status)).toEqual(['applied', 'applied', 'applied']);
        expect(await labelIdsOf(target.id)).toEqual([...ids].sort());
        expect((await eventsOf(target.id)).filter((row) => row.kind === 'label_added')).toHaveLength(3);
      }
    });

    it('is a no-op for a label the issue has: no row, no Activity, no change', async () => {
      const target = await newIssue();
      const { id: labelId } = await createLabelAs(owner(), 'Twice');
      await addLabel(owner(), target.id, labelId);
      const written = await changeCount();
      const events = (await eventsOf(target.id)).length;

      expect(await addLabel(teamMember(), target.id, labelId)).toMatchObject({ status: 'applied', result: {} });
      expect(await labelIdsOf(target.id)).toEqual([labelId]);
      expect((await eventsOf(target.id)).length).toBe(events);
      expect(await changeCount()).toBe(written);
    });

    it('writes one row and one entry when the same add arrives twice at once', async () => {
      const target = await newIssue();
      const { id: labelId } = await createLabelAs(owner(), 'Twice at once');
      const results = await Promise.all([
        addLabel(owner(), target.id, labelId),
        addLabel(teamMember(), target.id, labelId),
      ]);
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await labelIdsOf(target.id)).toEqual([labelId]);
      expect((await eventsOf(target.id)).filter((row) => row.kind === 'label_added')).toHaveLength(1);
    });

    it('does not show the row to a person who cannot see the project', async () => {
      const target = await newIssue(fixture.private.project.id);
      const { id: labelId } = await createLabelAs(owner(), 'Private tag');
      const ownerBefore = await baseline(owner());
      const memberBefore = await baseline(teamMember());
      expect((await addLabel(projectMemberId(), target.id, labelId)).status).toBe('applied');
      const pulled = await since(teamMember(), memberBefore);
      expect(JSON.stringify(pulled)).not.toContain(target.id);
      expect(upserts(pulled, 'issue_label')).toEqual([]);
      expect(upserts(await since(owner(), ownerBefore), 'issue_label')).toHaveLength(1);
    });

    describe('is rejected', () => {
      const expectUntouched = async (run: () => Promise<MutationResultEntry>, code: string) => {
        const written = await changeCount();
        const labels = await database.db.select().from(issueLabel);
        expect(await run()).toMatchObject({ status: 'rejected', code });
        expect(await changeCount()).toBe(written);
        expect(await database.db.select().from(issueLabel)).toHaveLength(labels.length);
      };

      it('not_found for an issue the person cannot see, or that does not exist', async () => {
        const hidden = await newIssue(fixture.private.project.id);
        const { id: labelId } = await createLabelAs(owner(), 'Hidden target');
        await expectUntouched(() => addLabel(teamMember(), hidden.id, labelId), 'not_found');
        await expectUntouched(() => addLabel(nonMember(), fixture.public.issue.id, labelId), 'not_found');
        await expectUntouched(() => addLabel(owner(), uuid7(), labelId), 'not_found');
      });

      it('not_found for a label that does not exist or is in another workspace', async () => {
        const target = await newIssue();
        const foreign = await createLabel(database.db);
        await expectUntouched(() => addLabel(owner(), target.id, uuid7()), 'not_found');
        await expectUntouched(() => addLabel(owner(), target.id, foreign.id), 'not_found');
      });

      it('not_found for a label of another workspace on an issue of another workspace', async () => {
        const other = await createProject(database.db);
        const foreignIssue = await createIssue(database.db, { projectId: other.id });
        const foreign = await createLabel(database.db, { workspaceId: other.workspaceId });
        await expectUntouched(() => addLabel(owner(), foreignIssue.id, foreign.id), 'not_found');
      });

      it('archived for an issue of an archived project, after the label is found', async () => {
        const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
        const target = await createIssue(database.db, { projectId: archived.id });
        const { id: labelId } = await createLabelAs(owner(), 'Archived target');
        await expectUntouched(() => addLabel(owner(), target.id, labelId), 'archived');
        await expectUntouched(() => addLabel(owner(), target.id, uuid7()), 'not_found');
      });

      it('validation_failed for a bad id or a key the mutation does not have', async () => {
        for (const args of [
          { issue_id: 'nope', label_id: uuid7() },
          { issue_id: uuid7() },
          { issue_id: uuid7(), label_id: uuid7(), extra: 1 },
        ]) {
          expect(await run(owner(), 'issue.add_label', args)).toMatchObject({
            status: 'rejected',
            code: 'validation_failed',
          });
        }
      });
    });
  });

  describe('issue.remove_label', () => {
    it('removes the label with a label_removed entry and a delete change, which a pull brings', async () => {
      const target = await newIssue();
      const { id: labelId } = await createLabelAs(owner(), 'To remove');
      await addLabel(owner(), target.id, labelId);
      const [row] = await database.db.select().from(issueLabel).where(eq(issueLabel.issueId, target.id));
      const before = await baseline(owner());

      expect(await removeLabel(teamMember(), target.id, labelId)).toMatchObject({ status: 'applied', result: {} });
      expect(await labelIdsOf(target.id)).toEqual([]);
      const events = (await eventsOf(target.id)).filter((entry) => entry.kind === 'label_removed');
      expect(events).toEqual([expect.objectContaining({ actorId: teamMember(), data: { label_id: labelId } })]);
      expect(await changesOf(row?.id ?? '')).toEqual([
        expect.objectContaining({ op: 'upsert' }),
        expect.objectContaining({ entity: 'issue_label', op: 'delete', projectId: fixture.public.project.id }),
      ]);

      const pulled = await since(owner(), before);
      expect(pulled.changes).toEqual(
        expect.arrayContaining([expect.objectContaining({ entity: 'issue_label', op: 'delete', id: row?.id })]),
      );
      // The label itself stays: labels aren't deleted in the MVP.
      expect(await database.db.select().from(label).where(eq(label.id, labelId))).toHaveLength(1);
    });

    it('is a no-op for a label the issue does not have', async () => {
      const target = await newIssue();
      const { id: labelId } = await createLabelAs(owner(), 'Never added');
      const written = await changeCount();
      expect(await removeLabel(owner(), target.id, labelId)).toMatchObject({ status: 'applied', result: {} });
      expect(await changeCount()).toBe(written);
      expect((await eventsOf(target.id)).filter((entry) => entry.kind === 'label_removed')).toEqual([]);
    });

    it('removes only the one label, and an add and a remove of different labels both stick', async () => {
      const target = await newIssue();
      const [keep, drop, add] = await Promise.all(
        ['Keep', 'Drop', 'Add'].map((name) =>
          createLabel(database.db, { workspaceId: workspaceId(), name: `${name} ${uuid7()}` }),
        ),
      );
      await createIssueLabel(database.db, { issueId: target.id, labelId: keep?.id });
      await createIssueLabel(database.db, { issueId: target.id, labelId: drop?.id });
      const results = await Promise.all([
        removeLabel(owner(), target.id, drop?.id ?? ''),
        addLabel(teamMember(), target.id, add?.id ?? ''),
      ]);
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await labelIdsOf(target.id)).toEqual([keep?.id ?? '', add?.id ?? ''].sort());
    });

    it('is rejected not_found, archived and validation_failed as add is', async () => {
      const hidden = await newIssue(fixture.private.project.id);
      const { id: labelId } = await createLabelAs(owner(), 'Remove checks');
      await createIssueLabel(database.db, { issueId: hidden.id, labelId });
      const written = await changeCount();
      expect(await removeLabel(teamMember(), hidden.id, labelId)).toMatchObject({
        status: 'rejected',
        code: 'not_found',
      });
      expect(await removeLabel(owner(), hidden.id, uuid7())).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await removeLabel(owner(), uuid7(), labelId)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await labelIdsOf(hidden.id)).toEqual([labelId]);

      const archived = await createProject(database.db, { teamId: fixture.team.id, archivedAt: new Date() });
      const archivedIssue = await createIssue(database.db, { projectId: archived.id });
      await createIssueLabel(database.db, { issueId: archivedIssue.id, labelId });
      expect(await removeLabel(owner(), archivedIssue.id, labelId)).toMatchObject({
        status: 'rejected',
        code: 'archived',
      });
      expect(await labelIdsOf(archivedIssue.id)).toEqual([labelId]);
      expect(await run(owner(), 'issue.remove_label', { issue_id: 'nope', label_id: labelId })).toMatchObject({
        status: 'rejected',
        code: 'validation_failed',
      });
      expect(await changeCount()).toBe(written);
    });
  });

  it('applies a queued batch of label work in order, as a client that was offline sends it', async () => {
    const target = await newIssue();
    const newLabel = uuid7();
    const [created, added, again, removed] = await pushAs(owner(), [
      { mutation_id: uuid7(), name: 'label.create', args: { id: newLabel, name: `Batch ${newLabel}`, color: 'green' } },
      { mutation_id: uuid7(), name: 'issue.add_label', args: { issue_id: target.id, label_id: newLabel } },
      { mutation_id: uuid7(), name: 'issue.add_label', args: { issue_id: target.id, label_id: newLabel } },
      { mutation_id: uuid7(), name: 'issue.remove_label', args: { issue_id: target.id, label_id: newLabel } },
    ]);
    expect([created, added, again, removed].map((result) => result?.status)).toEqual([
      'applied',
      'applied',
      'applied',
      'applied',
    ]);
    expect(await labelIdsOf(target.id)).toEqual([]);
    expect((await eventsOf(target.id)).map((event) => event.kind).filter((kind) => kind.startsWith('label_'))).toEqual([
      'label_added',
      'label_removed',
    ]);
  });

  it('sends the same push twice and changes nothing the second time', async () => {
    const target = await newIssue();
    const { id: labelId } = await createLabelAs(owner(), 'Idempotent');
    const envelope: MutationEnvelope = {
      mutation_id: uuid7(),
      name: 'issue.add_label',
      args: { issue_id: target.id, label_id: labelId },
    };
    const clientId = uuid7();
    const send = async () => {
      const response = await request(app.getHttpServer())
        .post('/api/sync/push')
        .set(TEST_USER_HEADER, owner())
        .send({ protocol_version: 1, workspace_id: workspaceId(), client_id: clientId, mutations: [envelope] })
        .expect(200);
      return response.body;
    };
    const first = await send();
    const written = await changeCount();
    expect(await send()).toEqual(first);
    expect(await changeCount()).toBe(written);
    expect(await labelIdsOf(target.id)).toEqual([labelId]);
    expect(
      await database.db
        .select()
        .from(label)
        .where(and(eq(label.id, labelId))),
    ).toHaveLength(1);
  });
});
