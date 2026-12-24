import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationEnvelope, type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { activityEvent, issue, issueRelation, team, workspaceMember } from '../../database/schema.js';
import { PermissionService } from '../../permission/permission.service.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';
import { issueCreate } from './issue.js';

// Triage and SLA (#708) through the real endpoint: where a new issue starts, snoozing, marking duplicates, the team's
// settings and the SLA times of queued changes.

let counter = 0;
const next = () => (++counter).toString(16).padStart(12, '0');
/** A `mutation_id` made at `time`. */
const uuid7At = (time: number) => {
  const hex = time.toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-${next()}`;
};
const uuid7 = () => uuid7At(Date.now());

const HOUR = 3_600_000;

describe.runIf(hasTestDatabase)('triage and SLA', () => {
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

  const run = async (
    userId: string,
    name: string,
    args: Record<string, unknown>,
    mutationId = uuid7(),
  ): Promise<MutationResultEntry> => {
    const mutation: MutationEnvelope = { mutation_id: mutationId, name, args };
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: fixture.workspace.id, client_id: uuid7(), mutations: [mutation] })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };

  const rules = (values: Partial<typeof team.$inferInsert>) =>
    database.db.update(team).set(values).where(eq(team.id, fixture.team.id));
  const projectId = () => fixture.public.project.id;
  const row = async (id: string) => {
    const [found] = await database.db.select().from(issue).where(eq(issue.id, id));
    if (!found) throw new Error('No issue');
    return found;
  };
  const create = async (userId: string, args: Record<string, unknown> = {}, mutationId?: string) => {
    const id = uuid7();
    const result = await run(
      userId,
      'issue.create',
      { id, project_id: projectId(), title: 'New', ...args },
      mutationId,
    );
    expect(result, JSON.stringify(result)).toMatchObject({ status: 'applied' });
    return row(id);
  };
  const inTriage = () => createIssue(database.db, { projectId: projectId(), status: 'triage' });

  it('starts an issue in triage only where the queue is on and nobody of the team made it', async () => {
    await rules({ triageEnabled: false });
    expect((await create(owner())).status).toBe('backlog');

    await rules({ triageEnabled: true });
    expect((await create(owner())).status).toBe('triage');
    expect((await create(teamMember())).status).toBe('backlog');
    // A status the person named is theirs to choose.
    expect((await create(owner(), { status: 'todo' })).status).toBe('todo');
  });

  it('takes an integration’s issue to triage and a schedule’s to the backlog, whoever stands behind them', async () => {
    await rules({ triageEnabled: true });
    const make = async (userId: string, origin: 'integration' | 'schedule') => {
      const id = uuid7();
      await database.db.transaction((tx) =>
        issueCreate(
          { id, project_id: projectId(), title: 'Made by the server' },
          {
            tx,
            actor: { userId, workspaceId: fixture.workspace.id },
            permissions: app.get(PermissionService),
            now: new Date(),
            origin,
          },
        ),
      );
      return (await row(id)).status;
    };
    expect(await make(teamMember(), 'integration')).toBe('triage');
    expect(await make(owner(), 'schedule')).toBe('backlog');
  });

  it('snoozes an issue in triage until a comment or a decision brings it back', async () => {
    const until = '2099-01-05T09:00:00.000Z';
    const waiting = await inTriage();
    expect(await run(teamMember(), 'issue.snooze', { issue_id: waiting.id, until })).toMatchObject({
      status: 'applied',
    });
    // Who to tell when it ends; the snooze itself is no edit of the issue.
    expect(await row(waiting.id)).toMatchObject({
      snoozedUntil: new Date(until),
      snoozedBy: teamMember(),
      updatedAt: waiting.updatedAt,
    });

    await run(teamMember(), 'comment.create', { id: uuid7(), issue_id: waiting.id, body: 'More news' });
    expect((await row(waiting.id)).snoozedUntil).toBeNull();

    await run(teamMember(), 'issue.snooze', { issue_id: waiting.id, until });
    await run(teamMember(), 'issue.set_status', { issue_id: waiting.id, status: 'backlog' });
    expect((await row(waiting.id)).snoozedUntil).toBeNull();
    // Accepted meanwhile: snoozing it changes nothing.
    expect(await run(teamMember(), 'issue.snooze', { issue_id: waiting.id, until })).toMatchObject({
      status: 'applied',
    });
    expect((await row(waiting.id)).snoozedUntil).toBeNull();
  });

  it('marks a duplicate: the status, the relation and both Activity entries', async () => {
    const original = await createIssue(database.db, { projectId: projectId() });
    const copy = await inTriage();
    expect(
      await run(teamMember(), 'issue.mark_duplicate', { issue_id: copy.id, duplicate_of_id: original.id }),
    ).toEqual(expect.objectContaining({ status: 'applied', result: {} }));
    expect((await row(copy.id)).status).toBe('duplicate');
    const relations = await database.db.select().from(issueRelation).where(eq(issueRelation.issueId, copy.id));
    expect(relations).toEqual([expect.objectContaining({ relatedIssueId: original.id, type: 'duplicate_of' })]);
    const events = await database.db.select().from(activityEvent).where(eq(activityEvent.issueId, copy.id));
    expect(events.map((event) => event.kind)).toEqual(expect.arrayContaining(['status_changed', 'relation_added']));

    expect(
      await run(teamMember(), 'issue.mark_duplicate', { issue_id: copy.id, duplicate_of_id: copy.id }),
    ).toMatchObject({ status: 'rejected', code: 'validation_failed' });
  });

  it('lets an owner or an admin turn the queue on and set the rules, and no member', async () => {
    await rules({ triageEnabled: false, slaUrgentHours: null });
    const teamId = fixture.team.id;
    for (const [name, args] of [
      ['team.set_triage', { team_id: teamId, enabled: true }],
      ['team.set_sla_rules', { team_id: teamId, urgent: 24 }],
    ] as const) {
      expect(await run(teamMember(), name, args)).toMatchObject({ status: 'rejected', code: 'forbidden' });
      expect(await run(owner(), name, args)).toMatchObject({ status: 'applied' });
    }
    const [saved] = await database.db.select().from(team).where(eq(team.id, teamId));
    expect(saved).toMatchObject({ triageEnabled: true, slaUrgentHours: 24, slaHighHours: null });
    expect(await run(owner(), 'team.set_sla_rules', { team_id: teamId, urgent: 0 })).toMatchObject({
      status: 'rejected',
      code: 'validation_failed',
    });
    expect(await run(owner(), 'team.set_sla_rules', { team_id: teamId })).toMatchObject({
      status: 'rejected',
      code: 'validation_failed',
    });
  });

  /** Runs `body` with the person in that workspace role and the fixture's team as given, then puts both back. */
  const as = async (userId: string, role: 'admin' | 'guest', body: () => Promise<void>) => {
    const theirs = and(eq(workspaceMember.workspaceId, fixture.workspace.id), eq(workspaceMember.userId, userId));
    await database.db.update(workspaceMember).set({ role }).where(theirs);
    try {
      await body();
    } finally {
      await database.db.update(workspaceMember).set({ role: 'member' }).where(theirs);
    }
  };
  const nonMember = () => fixture.viewers.nonMember.actor.userId;
  const settings = () =>
    [
      ['team.set_triage', { team_id: fixture.team.id, enabled: true }],
      ['team.set_sla_rules', { team_id: fixture.team.id, urgent: 24 }],
    ] as const;

  it('gives the settings to an admin only on a team they see, and never to a guest', async () => {
    await rules({ triageEnabled: false, slaUrgentHours: null });
    await as(nonMember(), 'admin', async () => {
      for (const [name, args] of settings()) {
        expect(await run(nonMember(), name, args)).toMatchObject({ status: 'rejected', code: 'not_found' });
      }
    });
    await as(teamMember(), 'guest', async () => {
      for (const [name, args] of settings()) {
        expect(await run(teamMember(), name, args)).toMatchObject({ status: 'rejected', code: 'forbidden' });
      }
    });
    await as(teamMember(), 'admin', async () => {
      for (const [name, args] of settings()) {
        expect(await run(teamMember(), name, args)).toMatchObject({ status: 'applied' });
      }
    });
  });

  it('lets a guest of the team triage, and a guest outside it nothing, even where the team is public', async () => {
    await rules({ triageEnabled: true, access: 'public' });
    const original = await createIssue(database.db, { projectId: projectId() });
    const waiting = await inTriage();
    const actions = [
      ['issue.snooze', { issue_id: waiting.id, until: '2099-01-05T09:00:00.000Z' }],
      ['issue.mark_duplicate', { issue_id: waiting.id, duplicate_of_id: original.id }],
    ] as const;
    try {
      await as(nonMember(), 'guest', async () => {
        for (const [name, args] of actions) {
          expect(await run(nonMember(), name, args)).toMatchObject({ status: 'rejected', code: 'not_found' });
        }
      });
      await as(teamMember(), 'guest', async () => {
        for (const [name, args] of actions) {
          expect(await run(teamMember(), name, args)).toMatchObject({ status: 'applied' });
        }
      });
      // A public team: someone of the workspace who is not in it may work in it, and their new issue waits in triage.
      expect((await create(nonMember())).status).toBe('triage');
    } finally {
      await rules({ access: 'private' });
    }
  });

  it('counts the SLA of a change made offline from when it was made', async () => {
    await rules({ triageEnabled: false, slaUrgentHours: 24, slaHighHours: 48 });
    const madeAt = Date.now() - 3 * HOUR;
    const made = await create(teamMember(), { priority: 'urgent' }, uuid7At(madeAt));
    expect(made.slaStartedAt?.getTime()).toBe(madeAt);
    expect(made.slaBreachesAt?.getTime()).toBe(madeAt + 24 * HOUR);

    // Another priority: the deadline of its rule, from the same start.
    await run(teamMember(), 'issue.set_priority', { issue_id: made.id, priority: 'high' });
    expect((await row(made.id)).slaBreachesAt?.getTime()).toBe(madeAt + 48 * HOUR);

    const doneAt = Date.now() - HOUR;
    await run(teamMember(), 'issue.set_status', { issue_id: made.id, status: 'done' }, uuid7At(doneAt));
    expect((await row(made.id)).slaCompletedAt?.getTime()).toBe(doneAt);

    await run(teamMember(), 'issue.set_status', { issue_id: made.id, status: 'canceled' });
    expect(await row(made.id)).toMatchObject({ slaStartedAt: null, slaBreachesAt: null, slaCompletedAt: null });
  });
});
