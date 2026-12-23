import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationEnvelope, type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, issueLabel, label } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue, createIssueLabel, createLabel } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// Label groups, edits, delete and merge (#697) through the real push. Who may do them is in the leak suite; what a local
// copy keeps is in the property tests and in vector 27.

let counter = 0;
const uuid7 = () => `0193fa00-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('the labels of a workspace', () => {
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

  const workspaceId = () => fixture.workspace.id;
  const owner = () => fixture.viewers.owner.actor.userId;
  const member = () => fixture.viewers.teamMember.actor.userId;

  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const mutation: MutationEnvelope = { mutation_id: uuid7(), name, args };
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), client_id: uuid7(), mutations: [mutation] })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };

  let names = 0;
  const make = (overrides: Parameters<typeof createLabel>[1] = {}) =>
    createLabel(database.db, { workspaceId: workspaceId(), name: `Spec ${++names}`, ...overrides });
  const issueWith = async (...labelIds: string[]) => {
    const issue = await createIssue(database.db, { projectId: fixture.public.project.id });
    for (const labelId of labelIds) await createIssueLabel(database.db, { issueId: issue.id, labelId });
    return issue.id;
  };
  const labelsOf = async (issueId: string) =>
    (await database.db.select().from(issueLabel).where(eq(issueLabel.issueId, issueId)))
      .map((row) => row.labelId)
      .sort();
  const row = async (id: string) => (await database.db.select().from(label).where(eq(label.id, id)))[0];
  /** The Activity about labels. */
  const labelEvents = async (issueId: string) =>
    (
      await database.db
        .select({ kind: activityEvent.kind })
        .from(activityEvent)
        .where(eq(activityEvent.issueId, issueId))
    )
      .map((event) => event.kind)
      .filter((kind) => kind.startsWith('label_'))
      .sort();

  it('keeps one label of a group on an issue: an add takes the other off', async () => {
    const group = await make({ isGroup: true });
    const [bug, feature] = [await make({ parentId: group.id }), await make({ parentId: group.id })];
    const plain = await make();
    const issueId = await issueWith(bug.id, plain.id);
    const result = await run(member(), 'issue.add_label', { issue_id: issueId, label_id: feature.id });
    expect(result.status).toBe('applied');
    expect(await labelsOf(issueId)).toEqual([feature.id, plain.id].sort());
    expect(await labelEvents(issueId)).toEqual(['label_added', 'label_removed']);
  });

  it('never puts a group on an issue: an add is refused, and a new issue is made without it', async () => {
    const group = await make({ isGroup: true });
    const issueId = await issueWith();
    expect(await run(member(), 'issue.add_label', { issue_id: issueId, label_id: group.id })).toMatchObject({
      status: 'rejected',
      code: 'validation_failed',
    });
    const id = uuid7();
    const created = await run(member(), 'issue.create', {
      id,
      project_id: fixture.public.project.id,
      title: 'With a group',
      label_ids: [group.id],
    });
    expect(created.status).toBe('applied');
    expect(await labelsOf(id)).toEqual([]);
  });

  it('makes an issue without a label that was deleted or merged since it was written', async () => {
    const [deleted, merged, kept] = [await make(), await make(), await make()];
    await run(owner(), 'label.delete', { label_id: deleted.id });
    await run(owner(), 'label.merge', { label_id: merged.id, into_label_id: kept.id });
    const id = uuid7();
    const result = await run(member(), 'issue.create', {
      id,
      project_id: fixture.public.project.id,
      title: 'Written offline',
      label_ids: [deleted.id, merged.id, kept.id],
    });
    expect(result.status).toBe('applied');
    expect(await labelsOf(id)).toEqual([kept.id]);
  });

  it('gives a new issue the last of two labels of a group', async () => {
    const group = await make({ isGroup: true });
    const [first, second] = [await make({ parentId: group.id }), await make({ parentId: group.id })];
    const id = uuid7();
    const result = await run(member(), 'issue.create', {
      id,
      project_id: fixture.public.project.id,
      title: 'Two of a group',
      label_ids: [first.id, second.id],
    });
    expect(result.status).toBe('applied');
    expect(await labelsOf(id)).toEqual([second.id]);
  });

  it('edits a label, refusing a name that is used and a parent that is no group', async () => {
    const [one, two] = [await make(), await make()];
    expect(await run(member(), 'label.update', { label_id: one.id, name: two.name.toUpperCase() })).toMatchObject({
      status: 'rejected',
      code: 'label_name_taken',
    });
    expect(await run(member(), 'label.update', { label_id: one.id, parent_id: two.id })).toMatchObject({
      status: 'rejected',
      code: 'invalid_label',
    });
    // Its own name in another case is free.
    const renamed = await run(member(), 'label.update', {
      label_id: one.id,
      name: one.name.toUpperCase(),
      description: '  Says what  ',
    });
    expect(renamed.status).toBe('applied');
    expect(await row(one.id)).toMatchObject({ name: one.name.toUpperCase(), description: 'Says what' });
  });

  it('does not move a label into a group where an issue would then have two', async () => {
    const group = await make({ isGroup: true });
    const inside = await make({ parentId: group.id });
    const outside = await make();
    await issueWith(inside.id, outside.id);
    expect(await run(member(), 'label.update', { label_id: outside.id, parent_id: group.id })).toMatchObject({
      status: 'rejected',
      code: 'invalid_label',
    });
  });

  it('takes a deleted label off its issues, and lets the labels of a deleted group stay', async () => {
    const group = await make({ isGroup: true });
    const child = await make({ parentId: group.id });
    const issueId = await issueWith(child.id);
    expect((await run(owner(), 'label.delete', { label_id: group.id })).status).toBe('applied');
    expect(await row(group.id)).toBeUndefined();
    expect((await row(child.id))?.parentId).toBeNull();
    expect(await labelsOf(issueId)).toEqual([child.id]);
    expect((await run(owner(), 'label.delete', { label_id: child.id })).status).toBe('applied');
    expect(await labelsOf(issueId)).toEqual([]);
  });

  it('merges: the issues get the other label, unless they have it or another of its group', async () => {
    const group = await make({ isGroup: true });
    const target = await make({ parentId: group.id });
    const sibling = await make();
    const source = await make();
    await database.db.update(label).set({ parentId: group.id }).where(eq(label.id, sibling.id));
    const plain = await issueWith(source.id);
    const both = await issueWith(source.id, target.id);
    const grouped = await issueWith(source.id, sibling.id);
    expect((await run(owner(), 'label.merge', { label_id: source.id, into_label_id: target.id })).status).toBe(
      'applied',
    );
    expect(await row(source.id)).toBeUndefined();
    expect(await labelsOf(plain)).toEqual([target.id]);
    expect(await labelsOf(both)).toEqual([target.id]);
    expect(await labelsOf(grouped)).toEqual([sibling.id]);
    expect(await labelEvents(plain)).toEqual([]);
  });

  it('refuses to merge a group or a label into itself, and a member deleting or merging', async () => {
    const group = await make({ isGroup: true });
    const one = await make();
    for (const args of [
      { label_id: one.id, into_label_id: group.id },
      { label_id: one.id, into_label_id: one.id },
    ]) {
      expect(await run(owner(), 'label.merge', args)).toMatchObject({ status: 'rejected', code: 'invalid_label' });
    }
    expect(await run(member(), 'label.delete', { label_id: one.id })).toMatchObject({
      status: 'rejected',
      code: 'forbidden',
    });
  });
});
