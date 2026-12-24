import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CLOCK } from '../common/clock.js';
import { CONFIG, loadConfig } from '../config/config.js';
import {
  change,
  issue,
  issueLabel,
  issueTemplate,
  label,
  project,
  team,
  workspace,
  workspaceCounter,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssueTemplate,
  createLabel,
  createProject,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { createPinnedClock } from '../test/fixed-clock.js';
import { RecurringIssues } from './recurring-issues.js';

// The job of repeating templates (#703), with the day fixed by the test.

describe.runIf(hasTestDatabase)('the recurring issues job', () => {
  const database = setupTestDatabase();
  const clock = createPinnedClock();
  let app: INestApplication;
  let job: RecurringIssues;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    job = app.get(RecurringIssues);
  });

  afterAll(() => app?.close());

  beforeEach(async () => {
    clock.pin('2027-03-15');
    // The job looks at every schedule of the database: each test starts with none.
    await database.db.delete(issueTemplate);
  });

  async function world(overrides: Partial<typeof issueTemplate.$inferInsert> = {}) {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const { id: teamId } = await createTeam(database.db, { workspaceId });
    const member = (await createTeamMember(database.db, { teamId })).userId;
    const { id: projectId } = await createProject(database.db, { workspaceId, teamId });
    const template = await createIssueTemplate(database.db, {
      workspaceId,
      teamId,
      projectId,
      createdBy: member,
      name: 'Weekly review',
      repeatUnit: 'week',
      repeatEvery: 1,
      repeatFrom: '2027-03-01',
      repeatNext: '2027-03-15',
      repeatBy: member,
      ...overrides,
    });
    return { workspaceId, owner, teamId, member, projectId, template };
  }

  const issuesOf = (projectId: string) =>
    database.db.select().from(issue).where(eq(issue.projectId, projectId)).orderBy(asc(issue.number));
  const templateRow = async (id: string) =>
    (await database.db.select().from(issueTemplate).where(eq(issueTemplate.id, id)))[0];

  it('makes the issue and its sub-issues once, however often it runs', async () => {
    const { id: foreign } = await createWorkspace(database.db);
    const gone = await createLabel(database.db, { workspaceId: foreign });
    const w = await world({
      title: 'Review the week',
      description: 'Look back',
      status: 'todo',
      priority: 'high',
      dueInDays: 2,
      // On the team's scale; the sub-issue's 4 is not, so it is left out.
      estimate: 3,
      subIssues: [
        {
          title: 'Collect numbers',
          description: '',
          status: null,
          priority: null,
          estimate: 4,
          assignee_id: null,
          label_ids: [gone.id],
        },
      ],
    });
    await database.db.update(issueTemplate).set({ assigneeId: w.owner }).where(eq(issueTemplate.id, w.template.id));
    await database.db.update(team).set({ estimateScale: 'fibonacci' }).where(eq(team.id, w.teamId));

    expect(await job.run()).toEqual({ made: 1, skipped: 0 });
    expect(await job.run()).toEqual({ made: 0, skipped: 0 });

    const [parent, child, ...rest] = await issuesOf(w.projectId);
    expect(rest).toEqual([]);
    expect(parent).toMatchObject({
      title: 'Review the week',
      description: 'Look back',
      status: 'todo',
      priority: 'high',
      assigneeId: w.owner,
      creatorId: w.member,
      dueDate: '2027-03-17',
      estimate: 3,
      parentId: null,
    });
    expect(child).toMatchObject({ title: 'Collect numbers', status: 'backlog', estimate: null, parentId: parent?.id });
    // A label that is gone is left out.
    expect(
      await database.db
        .select()
        .from(issueLabel)
        .where(eq(issueLabel.issueId, child?.id ?? '')),
    ).toEqual([]);
    expect(await templateRow(w.template.id)).toMatchObject({ repeatNext: '2027-03-22', repeatLast: '2027-03-15' });
    expect(
      await database.db
        .select()
        .from(change)
        .where(and(eq(change.entity, 'issue_template'), eq(change.entityId, w.template.id))),
    ).toHaveLength(1);
  });

  it('makes one issue, of the latest date, after downtime', async () => {
    const w = await world({ repeatNext: '2027-03-01', dueInDays: 0 });
    clock.pin('2027-03-30');
    expect(await job.run()).toEqual({ made: 1, skipped: 0 });
    // The title of a template without one is its name.
    expect((await issuesOf(w.projectId)).map((row) => [row.title, row.dueDate])).toEqual([
      ['Weekly review', '2027-03-29'],
    ]);
    expect((await templateRow(w.template.id))?.repeatNext).toBe('2027-04-05');
  });

  it('runs beside itself without making two', async () => {
    const w = await world();
    const [a, b] = await Promise.all([job.run(), job.run()]);
    expect(a.made + b.made).toBe(1);
    expect(await issuesOf(w.projectId)).toHaveLength(1);
  });

  it('locks every label before the change counter, so renaming one can’t deadlock it', async () => {
    const w = await world();
    const { id: labelId } = await createLabel(database.db, { workspaceId: w.workspaceId });
    await database.db
      .update(issueTemplate)
      .set({
        subIssues: [
          {
            title: 'Step',
            description: '',
            status: null,
            priority: null,
            estimate: null,
            assignee_id: null,
            label_ids: [labelId],
          },
        ],
      })
      .where(eq(issueTemplate.id, w.template.id));

    let run: ReturnType<RecurringIssues['run']> | undefined;
    await database.db.transaction(async (tx) => {
      // What `label.update` holds when it goes on to the counter.
      await tx.select().from(label).where(eq(label.id, labelId)).for('update');
      run = job.run();
      await expect
        .poll(async () => {
          const { rows } = await database.db.execute(
            sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
          );
          return rows.length;
        })
        .toBe(1);
      await tx
        .select()
        .from(workspaceCounter)
        .where(eq(workspaceCounter.workspaceId, w.workspaceId))
        .for('update', { noWait: true });
    });
    expect(await run).toEqual({ made: 1, skipped: 0 });
  });

  it('waits for the date', async () => {
    const w = await world({ repeatNext: '2027-03-16' });
    expect(await job.run()).toEqual({ made: 0, skipped: 0 });
    expect(await issuesOf(w.projectId)).toEqual([]);
  });

  it('passes a date over when the project is archived or who saved the schedule can’t see it', async () => {
    const archived = await world();
    await database.db.update(project).set({ archivedAt: new Date() }).where(eq(project.id, archived.projectId));
    const lost = await world();
    await database.db.update(project).set({ access: 'private' }).where(eq(project.id, lost.projectId));

    expect(await job.run()).toEqual({ made: 0, skipped: 2 });
    for (const w of [archived, lost]) {
      expect(await issuesOf(w.projectId)).toEqual([]);
      expect(await templateRow(w.template.id)).toMatchObject({ repeatNext: '2027-03-22', repeatLast: null });
    }
  });

  it('leaves a workspace scheduled for deletion alone', async () => {
    const w = await world();
    await database.db
      .update(workspace)
      .set({ deleteAfter: new Date('2027-04-01T00:00:00Z') })
      .where(eq(workspace.id, w.workspaceId));
    expect(await job.run()).toEqual({ made: 0, skipped: 0 });
    expect((await templateRow(w.template.id))?.repeatNext).toBe('2027-03-15');
  });
});
