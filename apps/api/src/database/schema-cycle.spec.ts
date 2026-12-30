import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createCycle, createIssue, createProject, createTeam, createWorkspace } from '../test/factories.js';
import { CHECK, expectViolation, FOREIGN_KEY, RESTRICT, UNIQUE } from '../test/violations.js';
import { cycle, issue, team } from './schema.js';

describe.runIf(hasTestDatabase)('schema: cycle', () => {
  const database = setupTestDatabase();

  it('gives a team cycles off, two weeks, starting on Monday', async () => {
    const row = await createTeam(database.db);
    expect(row).toMatchObject({
      cyclesEnabled: false,
      cycleLengthWeeks: 2,
      cycleStartWeekday: 1,
      cycleSettingsBy: null,
    });
  });

  it.each([
    ['a length of 0 weeks', { cycleLengthWeeks: 0 }, 'team_cycle_length_weeks_check'],
    ['a length of 9 weeks', { cycleLengthWeeks: 9 }, 'team_cycle_length_weeks_check'],
    ['a cooldown of 5 weeks', { cycleCooldownWeeks: 5 }, 'team_cycle_cooldown_weeks_check'],
    ['a start day of 7', { cycleStartWeekday: 7 }, 'team_cycle_start_weekday_check'],
    ['a start day of -1', { cycleStartWeekday: -1 }, 'team_cycle_start_weekday_check'],
  ])('refuses %s', async (_, change, constraint) => {
    const row = await createTeam(database.db);
    await expectViolation(database.db.update(team).set(change).where(eq(team.id, row.id)), CHECK, constraint);
  });

  it('numbers cycles per team: a number is used once in a team, and again in another', async () => {
    const first = await createCycle(database.db);
    expect(first.number).toBe(1);
    await expectViolation(
      createCycle(database.db, { teamId: first.teamId, number: 1, startsOn: '2026-02-01', endsOn: '2026-02-14' }),
      UNIQUE,
      'cycle_team_id_number_unique',
    );
    expect((await createCycle(database.db)).number).toBe(1);
  });

  it('refuses an end before the start, accepts a one-day cycle, and refuses an empty name', async () => {
    await expectViolation(
      createCycle(database.db, { startsOn: '2026-03-02', endsOn: '2026-03-01' }),
      CHECK,
      'cycle_dates_check',
    );
    await expect(createCycle(database.db, { startsOn: '2026-03-02', endsOn: '2026-03-02' })).resolves.toBeDefined();
    await expectViolation(createCycle(database.db, { name: '  ' }), CHECK, 'cycle_name_check');
    await expect(createCycle(database.db, { name: null })).resolves.toMatchObject({ name: null });
  });

  it("keeps a cycle in its team's workspace", async () => {
    const { id: workspaceId } = await createWorkspace(database.db);
    const row = await createTeam(database.db);
    await expectViolation(
      database.db.insert(cycle).values({
        workspaceId,
        teamId: row.id,
        number: 1,
        startsOn: '2026-01-01',
        endsOn: '2026-01-07',
      }),
      FOREIGN_KEY,
      'cycle_team_fk',
    );
  });

  it('is never deleted while an issue is in it', async () => {
    const row = await createCycle(database.db);
    const { id: projectId } = await createProject(database.db, { teamId: row.teamId });
    const { id: issueId } = await createIssue(database.db, { projectId });
    await database.db.update(issue).set({ cycleId: row.id }).where(eq(issue.id, issueId));
    await expectViolation(
      database.db.delete(cycle).where(eq(cycle.id, row.id)),
      RESTRICT,
      'issue_cycle_id_cycle_id_fk',
    );
    await database.db.update(issue).set({ cycleId: null }).where(eq(issue.id, issueId));
    await expect(database.db.delete(cycle).where(eq(cycle.id, row.id))).resolves.toBeDefined();
  });
});
