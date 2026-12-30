// Team statuses (#714) in the database: what the two triggers of `0054_team-statuses` hold for every writer, the sync
// handlers or not (GitHub automation, auto-close, imports, moves).
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createIssue, createProject, createTeam } from '../test/factories.js';
import { CHECK, expectViolation, RESTRICT, UNIQUE } from '../test/violations.js';
import type { Db } from './database.js';
import { issue, teamStatus } from './schema.js';

describe.runIf(hasTestDatabase)('schema: team statuses', () => {
  const database = setupTestDatabase();

  const statusNamed = async (db: Db, teamId: string, name: string) => {
    const [row] = await db
      .select()
      .from(teamStatus)
      .where(and(eq(teamStatus.teamId, teamId), eq(teamStatus.name, name)));
    if (!row) throw new Error(`No status ${name}`);
    return row;
  };

  const addStatus = async (db: Db, teamId: string, workspaceId: string, name: string) => {
    const [row] = await db
      .insert(teamStatus)
      .values({ teamId, workspaceId, category: 'in_progress', name, position: 1 })
      .returning();
    if (!row) throw new Error('No status');
    return row;
  };

  const setUp = async () => {
    const db = database.db;
    const team = await createTeam(db);
    const project = await createProject(db, { teamId: team.id });
    const row = await createIssue(db, { projectId: project.id });
    const qa = await addStatus(db, team.id, team.workspaceId, 'In QA');
    const update = async (values: Partial<typeof issue.$inferInsert>) => {
      const [next] = await db.update(issue).set(values).where(eq(issue.id, row.id)).returning();
      if (!next) throw new Error('No issue');
      return next;
    };
    return { db, team, project, row, qa, update };
  };

  it('gives a new team one status per category, and a new issue the one of its category', async () => {
    const db = database.db;
    const team = await createTeam(db);
    const rows = await db.select().from(teamStatus).where(eq(teamStatus.teamId, team.id));
    expect(rows.map((row) => row.name).sort()).toEqual(
      ['Backlog', 'Canceled', 'Done', 'Duplicate', 'In Progress', 'In Review', 'Todo', 'Triage'].sort(),
    );
    const project = await createProject(db, { teamId: team.id });
    const made = await createIssue(db, { projectId: project.id, status: 'todo' });
    expect(made.statusId).toBe((await statusNamed(db, team.id, 'Todo')).id);
  });

  it('follows a write of the category alone, and keeps a status of the same category', async () => {
    const { db, team, qa, update } = await setUp();
    expect(await update({ statusId: qa.id, status: 'in_progress' })).toMatchObject({ statusId: qa.id });
    expect(await update({ status: 'in_progress' })).toMatchObject({ statusId: qa.id });
    expect(await update({ status: 'done' })).toMatchObject({ statusId: (await statusNamed(db, team.id, 'Done')).id });
    // A status of another category than the one written gives way.
    expect(await update({ statusId: qa.id })).toMatchObject({
      status: 'done',
      statusId: (await statusNamed(db, team.id, 'Done')).id,
    });
  });

  it('takes the status of the same name in the team a move goes to, else the first of the category', async () => {
    const { db, team, qa, update } = await setUp();
    await update({ status: 'in_progress', statusId: qa.id });
    const other = await createTeam(db, { workspaceId: team.workspaceId });
    const there = await addStatus(db, other.id, other.workspaceId, 'in qa');
    const target = await createProject(db, { teamId: other.id });
    expect(await update({ projectId: target.id, number: 900 })).toMatchObject({ statusId: there.id });

    const third = await createTeam(db, { workspaceId: team.workspaceId });
    const next = await createProject(db, { teamId: third.id });
    expect(await update({ projectId: next.id, number: 901 })).toMatchObject({
      statusId: (await statusNamed(db, third.id, 'In Progress')).id,
    });
  });

  it('passes over a status that is being deleted, for a write that was already on its way to it', async () => {
    const { db, team, qa, update } = await setUp();
    const done = await statusNamed(db, team.id, 'Done');
    const [released] = await db
      .insert(teamStatus)
      .values({ teamId: team.id, workspaceId: team.workspaceId, category: 'done', name: 'Released', position: 1 })
      .returning();
    if (!released) throw new Error('No status');
    await update({ status: 'in_progress', statusId: qa.id });
    let byCategory: ReturnType<typeof update> | undefined;
    await db.transaction(async (tx) => {
      await tx.delete(teamStatus).where(eq(teamStatus.id, done.id));
      // Names only the category, so it meets the first status of `done`: the one this transaction removes.
      byCategory = update({ status: 'done' });
      // Long enough for it to reach the status and wait there.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await expect(byCategory).resolves.toMatchObject({ status: 'done', statusId: released.id });
  });

  it('keeps names unique in a team, checks them, and keeps a status that has issues', async () => {
    const { db, team, qa, update } = await setUp();
    await expectViolation(
      addStatus(db, team.id, team.workspaceId, 'IN QA'),
      UNIQUE,
      'team_status_team_id_lower_name_unique',
    );
    await expectViolation(addStatus(db, team.id, team.workspaceId, '  '), CHECK, 'team_status_name_check');
    await update({ status: 'in_progress', statusId: qa.id });
    await expectViolation(
      db.delete(teamStatus).where(eq(teamStatus.id, qa.id)),
      RESTRICT,
      'issue_status_id_team_status_id_fk',
    );
  });
});
