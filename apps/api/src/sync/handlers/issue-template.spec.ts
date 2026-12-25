import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  ISSUE_TEMPLATE_LIMIT,
  type MutationEnvelope,
  type MutationResultEntry,
  pushResponseSchema,
} from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CLOCK } from '../../common/clock.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { change, issueTemplate, workspaceCounter } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createLabel,
  createProject,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../../test/factories.js';
import { createPinnedClock } from '../../test/fixed-clock.js';

// `issue_template.create`, `.update` and `.delete` (#703) through the real endpoint: who may change which template, what
// a template may name, and the next date of its schedule. Who receives a row is in the leak suite and
// `change-scope.spec.ts`; the issues a schedule makes are in `jobs/recurring-issues.spec.ts`.

let counter = 0;
const uuid7 = () => `0193fa00-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

const fields = (overrides: Record<string, unknown> = {}) => ({
  name: 'Release checklist',
  title: '',
  description: '',
  status: null,
  priority: null,
  assignee_id: null,
  label_ids: [] as string[],
  project_id: null,
  due_in_days: null,
  estimate: null,
  sub_issues: [],
  repeat: null,
  ...overrides,
});

const sub = (overrides: Record<string, unknown> = {}) => ({
  estimate: null,
  title: 'Write the notes',
  description: '',
  status: null,
  priority: null,
  assignee_id: null,
  label_ids: [] as string[],
  ...overrides,
});

describe.runIf(hasTestDatabase)('issue templates', () => {
  const database = setupTestDatabase();
  const clock = createPinnedClock();
  let app: INestApplication;

  beforeAll(async () => {
    clock.pin('2027-03-10');
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  /** A workspace with an owner, a team with a member and a public and a private project, and a member of no team. */
  async function world() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const { id: teamId } = await createTeam(database.db, { workspaceId });
    const member = (await createTeamMember(database.db, { teamId })).userId;
    const outsider = (await createWorkspaceMember(database.db, { workspaceId })).userId;
    const open = (await createProject(database.db, { workspaceId, teamId })).id;
    const secret = (await createProject(database.db, { workspaceId, teamId, access: 'private' })).id;
    return { workspaceId, owner, teamId, member, outsider, open, secret };
  }
  type World = Awaited<ReturnType<typeof world>>;

  async function run(w: World, userId: string, name: string, args: Record<string, unknown>) {
    const mutations = [{ mutation_id: uuid7(), name, args }] as MutationEnvelope[];
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: w.workspaceId, client_id: uuid7(), mutations })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Error('expected results');
    const [result] = parsed.results;
    if (!result) throw new Error('expected one result');
    return result;
  }

  const applied = (result: MutationResultEntry) =>
    expect(result, JSON.stringify(result)).toMatchObject({ status: 'applied' });
  const rejected = (result: MutationResultEntry, code: string) =>
    expect(result, JSON.stringify(result)).toMatchObject({ status: 'rejected', code });

  const rowOf = async (id: string) =>
    (await database.db.select().from(issueTemplate).where(eq(issueTemplate.id, id)))[0];
  const changesOf = (id: string) => database.db.select().from(change).where(eq(change.entityId, id));

  const create = async (w: World, userId: string, teamId: string | null, overrides: Record<string, unknown> = {}) => {
    const id = uuid7();
    const result = await run(w, userId, 'issue_template.create', { id, team_id: teamId, ...fields(overrides) });
    return { id, result };
  };

  it('keeps the limit for two creates at once', async () => {
    const w = await world();
    await database.db.insert(issueTemplate).values(
      Array.from({ length: ISSUE_TEMPLATE_LIMIT - 1 }, (_, index) => ({
        id: uuid7(),
        workspaceId: w.workspaceId,
        name: `Template ${index}`,
        title: '',
        description: '',
        labelIds: [],
        subIssues: [],
        createdBy: w.owner,
      })),
    );
    const create = () => run(w, w.owner, 'issue_template.create', { id: uuid7(), team_id: null, ...fields() });
    const running: Promise<MutationResultEntry>[] = [];
    // The counter is held, so neither has committed when the other counts.
    await database.db.transaction(async (tx) => {
      await tx.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, w.workspaceId)).for('update');
      for (const waiting of [1, 2]) {
        running.push(create());
        await vi.waitFor(async () => {
          const { rows } = await database.db.execute(
            sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
          );
          expect(rows).toHaveLength(waiting);
        });
      }
    });
    const results = await Promise.all(running);
    expect(results.map((result) => result.status).sort()).toEqual(['applied', 'rejected']);
    const held = await database.db.select().from(issueTemplate).where(eq(issueTemplate.workspaceId, w.workspaceId));
    expect(held).toHaveLength(ISSUE_TEMPLATE_LIMIT);
  }, 30_000);

  it('lets only an owner keep a workspace template', async () => {
    const w = await world();
    rejected((await create(w, w.member, null)).result, 'forbidden');
    const { id, result } = await create(w, w.owner, null);
    applied(result);
    expect(await rowOf(id)).toMatchObject({ teamId: null, createdBy: w.owner, repeatUnit: null });
    rejected(await run(w, w.member, 'issue_template.update', { template_id: id, ...fields() }), 'forbidden');
    rejected(await run(w, w.member, 'issue_template.delete', { template_id: id }), 'forbidden');
    rejected(
      await run(w, w.owner, 'issue_template.update', { template_id: id, ...fields({ project_id: w.open }) }),
      'validation_failed',
    );
    applied(await run(w, w.owner, 'issue_template.delete', { template_id: id }));
    expect(await rowOf(id)).toBeUndefined();
  });

  it('lets the team keep its templates, and hides them and their projects from the rest', async () => {
    const w = await world();
    const { id, result } = await create(w, w.member, w.teamId, { project_id: w.open, sub_issues: [sub()] });
    applied(result);
    expect((await rowOf(id))?.subIssues).toEqual([sub()]);
    rejected((await create(w, w.outsider, w.teamId)).result, 'not_found');
    rejected(await run(w, w.outsider, 'issue_template.delete', { template_id: id }), 'not_found');
    // A private project the member is not in: neither named nor read through a template.
    rejected((await create(w, w.member, w.teamId, { project_id: w.secret })).result, 'not_found');
    const hidden = await create(w, w.owner, w.teamId, { project_id: w.secret });
    applied(hidden.result);
    rejected(await run(w, w.member, 'issue_template.update', { template_id: hidden.id, ...fields() }), 'not_found');
    rejected(await run(w, w.member, 'issue_template.delete', { template_id: hidden.id }), 'not_found');
  });

  it('refuses a project of another team, an archived one, an unknown label and an assignee without access', async () => {
    const w = await world();
    const elsewhere = await createProject(database.db, { workspaceId: w.workspaceId });
    const archived = await createProject(database.db, {
      workspaceId: w.workspaceId,
      teamId: w.teamId,
      archivedAt: new Date(),
    });
    rejected((await create(w, w.owner, w.teamId, { project_id: elsewhere.id })).result, 'not_found');
    rejected((await create(w, w.owner, w.teamId, { project_id: archived.id })).result, 'archived');
    const foreign = await createWorkspace(database.db);
    const label = await createLabel(database.db, { workspaceId: foreign.id });
    rejected((await create(w, w.owner, w.teamId, { label_ids: [label.id] })).result, 'not_found');
    rejected(
      (await create(w, w.owner, w.teamId, { sub_issues: [sub({ label_ids: [label.id] })] })).result,
      'not_found',
    );
    rejected(
      (await create(w, w.owner, w.teamId, { project_id: w.secret, sub_issues: [sub({ assignee_id: w.member })] }))
        .result,
      'assignee_no_access',
    );
    rejected(
      (await create(w, w.owner, null, { assignee_id: '0193fa00-0000-7000-8000-00000000ffff' })).result,
      'assignee_no_access',
    );
  });

  it('stores one label of a group and no group, and follows a merge and a delete', async () => {
    const w = await world();
    const { workspaceId } = w;
    const group = await createLabel(database.db, { workspaceId, isGroup: true });
    const bug = await createLabel(database.db, { workspaceId, parentId: group.id });
    const chore = await createLabel(database.db, { workspaceId, parentId: group.id });
    const plain = await createLabel(database.db, { workspaceId });
    const other = await createLabel(database.db, { workspaceId });
    const { id, result } = await create(w, w.member, w.teamId, {
      label_ids: [group.id, bug.id, chore.id, plain.id],
      sub_issues: [sub({ label_ids: [plain.id] })],
    });
    applied(result);
    expect((await rowOf(id))?.labelIds).toEqual([chore.id, plain.id].sort());

    applied(await run(w, w.owner, 'label.merge', { label_id: plain.id, into_label_id: other.id }));
    expect((await rowOf(id))?.labelIds).toEqual([chore.id, other.id].sort());
    expect((await rowOf(id))?.subIssues[0]?.label_ids).toEqual([other.id]);
    // It has a label of the target's group already, so it keeps that one.
    applied(await run(w, w.owner, 'label.merge', { label_id: other.id, into_label_id: bug.id }));
    expect((await rowOf(id))?.labelIds).toEqual([chore.id]);
    expect((await rowOf(id))?.subIssues[0]?.label_ids).toEqual([bug.id]);

    const changed = (await changesOf(id)).length;
    applied(await run(w, w.owner, 'label.delete', { label_id: chore.id }));
    expect((await rowOf(id))?.labelIds).toEqual([]);
    expect((await changesOf(id)).length).toBe(changed + 1);
    // A label deleted since it was picked is left out, as in `issue.create`.
    applied(await run(w, w.member, 'issue_template.update', { template_id: id, ...fields({ label_ids: [chore.id] }) }));
    expect((await rowOf(id))?.labelIds).toEqual([]);
  });

  it('writes no change for values a template already has, and an id is used once', async () => {
    const w = await world();
    const { id, result } = await create(w, w.member, w.teamId, { sub_issues: [sub()] });
    applied(result);
    rejected(await run(w, w.member, 'issue_template.create', { id, team_id: w.teamId, ...fields() }), 'id_conflict');
    const before = (await changesOf(id)).length;
    applied(await run(w, w.member, 'issue_template.update', { template_id: id, ...fields({ sub_issues: [sub()] }) }));
    expect(await changesOf(id)).toHaveLength(before);
    applied(await run(w, w.member, 'issue_template.update', { template_id: id, ...fields({ name: 'Renamed' }) }));
    expect((await changesOf(id)).length).toBe(before + 1);
  });

  it('starts a schedule today at the earliest, and keeps its next date until the schedule changes', async () => {
    const w = await world();
    const weekly = { unit: 'week', every: 1, from: '2027-03-01' };
    const { id, result } = await create(w, w.member, w.teamId, { project_id: w.open, repeat: weekly });
    applied(result);
    // 2027-03-10 is a Wednesday; the schedule's days are Mondays.
    expect(await rowOf(id)).toMatchObject({ repeatNext: '2027-03-15', repeatBy: w.member, repeatLast: null });

    await database.db.update(issueTemplate).set({ repeatNext: '2027-03-08' }).where(eq(issueTemplate.id, id));
    const same = fields({ name: 'Renamed', project_id: w.open, repeat: weekly });
    applied(await run(w, w.owner, 'issue_template.update', { template_id: id, ...same }));
    // A date that is due stays due; who saved last makes the issues.
    expect(await rowOf(id)).toMatchObject({ repeatNext: '2027-03-08', repeatBy: w.owner });

    const daily = fields({ project_id: w.open, repeat: { unit: 'day', every: 1, from: '2027-03-01' } });
    applied(await run(w, w.owner, 'issue_template.update', { template_id: id, ...daily }));
    expect((await rowOf(id))?.repeatNext).toBe('2027-03-10');

    applied(await run(w, w.owner, 'issue_template.update', { template_id: id, ...fields({ project_id: w.open }) }));
    expect(await rowOf(id)).toMatchObject({ repeatUnit: null, repeatNext: null, repeatBy: null });
  });
});
