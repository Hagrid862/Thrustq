import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { activityPageSchema, type MutationResultEntry } from '@thrustq/shared';
import { asc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import type { Transaction } from '../../database/database.js';
import { activityEvent, change, comment, issue, notification, project } from '../../database/schema.js';
import { push, uuid7 } from '../../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createIssue, createProject } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// The times of an issue's comments, Activity and notifications, when writes overlap: they follow the order in which the
// writes were applied, not the order in which their transactions started. Each test starts a write, keeps it waiting
// for a lock while another write of the same issue is applied, and reads the order they ended up in.

describe.runIf(hasTestDatabase)('order of the Activity of one issue', () => {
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
  const publicIssue = () => createIssue(database.db, { projectId: fixture.public.project.id, creatorId: owner() });

  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const [result] = await push(app, userId, fixture.workspace.id, [{ name, args }]);
    expect(result?.status, JSON.stringify(result)).toBe('applied');
    return result as MutationResultEntry;
  };

  const waitingForALock = () =>
    expect
      .poll(async () => {
        const { rows } = await database.db.execute(
          sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
        );
        return rows.length;
      })
      .toBe(1);

  /** Starts `late`, which waits for the rows `lock` takes, then does `meanwhile` and lets go. */
  const applyFirst = async (
    lock: (tx: Transaction) => PromiseLike<unknown>,
    late: () => Promise<unknown>,
    meanwhile: (tx: Transaction) => PromiseLike<unknown>,
  ) => {
    let waiting: Promise<unknown> | undefined;
    await database.db.transaction(async (tx) => {
      await lock(tx);
      waiting = late();
      await waitingForALock();
      await meanwhile(tx);
    });
    await waiting;
  };

  const lockIssue = (issueId: string) => (tx: Transaction) =>
    tx.select().from(issue).where(eq(issue.id, issueId)).for('update');
  /** An entry written while the other write waits, stamped with the time it is written. */
  const otherEntry = (issueId: string) => (tx: Transaction) =>
    tx.insert(activityEvent).values({
      issueId,
      actorId: owner(),
      kind: 'title_changed',
      data: { from: 'a', to: 'b' },
      createdAt: sql`clock_timestamp()`,
    });

  const kindsOf = async (issueId: string) =>
    (
      await database.db
        .select({ kind: activityEvent.kind })
        .from(activityEvent)
        .where(eq(activityEvent.issueId, issueId))
        .orderBy(asc(activityEvent.createdAt), asc(activityEvent.id))
    ).map((row) => row.kind);

  /** Whether every comment and notification of the issue is later than the entry `otherEntry` wrote. */
  const laterThanTheOtherEntry = async (issueId: string) => {
    const { rows } = await database.db.execute<{ later: boolean }>(sql`
      select t.created_at > e.created_at as later
      from (
        select created_at from ${comment} where issue_id = ${issueId}
        union all select created_at from ${notification} where issue_id = ${issueId}
      ) as t, ${activityEvent} as e
      where e.issue_id = ${issueId} and e.kind = 'title_changed'`);
    return rows.map((row) => row.later);
  };

  it('puts a change that started first and was applied second last, in the API too', async () => {
    const row = await publicIssue();
    await applyFirst(
      // `set_assignee` locks the project before the issue; `set_status` only shares its key.
      (tx) => tx.select().from(project).where(eq(project.id, fixture.public.project.id)).for('no key update'),
      () => run(owner(), 'issue.set_assignee', { issue_id: row.id, assignee_id: teamMember() }),
      () => run(owner(), 'issue.set_status', { issue_id: row.id, status: 'done' }),
    );

    expect(await kindsOf(row.id)).toEqual(['issue_created', 'status_changed', 'assignee_changed']);
    const response = await request(app.getHttpServer())
      .get(`/api/issues/${row.id}/activity?workspace_id=${fixture.workspace.id}`)
      .set(TEST_USER_HEADER, owner())
      .expect(200);
    expect(activityPageSchema.parse(response.body).items.map((entry) => entry.kind)).toEqual([
      'issue_created',
      'status_changed',
      'assignee_changed',
    ]);
  });

  it('times a comment and its notifications when they are written', async () => {
    const row = await publicIssue();
    await applyFirst(
      lockIssue(row.id),
      () => run(teamMember(), 'comment.create', { id: uuid7(), issue_id: row.id, body: 'Hello' }),
      otherEntry(row.id),
    );

    expect(await kindsOf(row.id)).toEqual(['issue_created', 'title_changed', 'comment_created']);
    // The comment and the notification of the creator.
    expect(await laterThanTheOtherEntry(row.id)).toEqual([true, true]);
  });

  it('times an unassignment when it is written', async () => {
    const project = await createProject(database.db, { teamId: fixture.team.id });
    const row = await createIssue(database.db, {
      projectId: project.id,
      creatorId: owner(),
      assigneeId: teamMember(),
    });
    await applyFirst(
      lockIssue(row.id),
      // The project becomes private and the assignee is not one of its members: they are unassigned.
      () => run(owner(), 'project.set_access', { project_id: project.id, access: 'private', member_ids: [] }),
      otherEntry(row.id),
    );

    expect(await kindsOf(row.id)).toEqual(['issue_created', 'title_changed', 'assignee_changed']);
    // The change that records the entry carries its time, which is how the webhooks know it is new.
    const { rows } = await database.db.execute<{ same: boolean }>(sql`
      select c.created_at = e.created_at as same
      from ${change} as c join ${activityEvent} as e on e.id = c.entity_id
      where e.issue_id = ${row.id} and e.kind = 'assignee_changed'`);
    expect(rows).toEqual([{ same: true }]);
  });
});
