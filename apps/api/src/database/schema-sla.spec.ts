// Triage and SLA (#708) in the database: the `issue_triage_sla` trigger of `0055_triage-sla` says what `slaAfter` of
// the shared package says, so the server and an offline client show one SLA, for every writer of an issue.
import {
  type IssuePriority,
  type IssueStatus,
  type SlaRules,
  type SlaTimes,
  slaAfter,
  slaHoursOf,
} from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createIssue, createProject, createTeam } from '../test/factories.js';
import { issue, team, teamStatus } from './schema.js';

const RULES: SlaRules = { sla_urgent_hours: 4, sla_high_hours: 48, sla_medium_hours: null, sla_low_hours: 720 };
const OTHER_RULES: SlaRules = { sla_urgent_hours: null, sla_high_hours: 2, sla_medium_hours: 8, sla_low_hours: null };

const STATUSES: IssueStatus[] = [
  'triage',
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'done',
  'canceled',
  'duplicate',
];
const PRIORITIES: IssuePriority[] = ['urgent', 'high', 'medium', 'low', 'none'];

const times = (row: typeof issue.$inferSelect): SlaTimes => ({
  sla_started_at: row.slaStartedAt?.toISOString() ?? null,
  sla_breaches_at: row.slaBreachesAt?.toISOString() ?? null,
  sla_completed_at: row.slaCompletedAt?.toISOString() ?? null,
});

const columns = (rules: SlaRules) => ({
  slaUrgentHours: rules.sla_urgent_hours,
  slaHighHours: rules.sla_high_hours,
  slaMediumHours: rules.sla_medium_hours,
  slaLowHours: rules.sla_low_hours,
});

describe.runIf(hasTestDatabase)('schema: triage and SLA', () => {
  const database = setupTestDatabase();

  const ruledProject = async (rules: SlaRules) => {
    const ruled = await createTeam(database.db);
    await database.db.update(team).set(columns(rules)).where(eq(team.id, ruled.id));
    return createProject(database.db, { teamId: ruled.id });
  };

  const change = (id: string, values: Partial<typeof issue.$inferInsert>, at: string) =>
    database.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('thrustq.sla_at', ${at}, true)`);
      const [row] = await tx.update(issue).set(values).where(eq(issue.id, id)).returning();
      if (!row) throw new Error('No issue');
      return row;
    });

  it('keeps the same times as `slaAfter` over any run of status, priority and team changes', async () => {
    const projects = [await ruledProject(RULES), await ruledProject(OTHER_RULES)];
    const rules = [RULES, OTHER_RULES];
    // A small generator of its own, so the run is the same every time.
    let seed = 708;
    const next = (bound: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % bound;
    };
    const pick = <T>(of: readonly T[]): T => of[next(of.length)] as T;

    for (let issueNumber = 0; issueNumber < 6; issueNumber += 1) {
      let at = Date.parse('2026-12-01T08:00:00.000Z');
      let project = 0;
      const first = { status: pick(STATUSES), priority: pick(PRIORITIES) };
      const made = await database.db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('thrustq.sla_at', ${new Date(at).toISOString()}, true)`);
        return createIssue(tx, { projectId: projects[project]?.id as string, ...first });
      });
      let expected = slaAfter(null, first, slaHoursOf(rules[project], first.priority), new Date(at).toISOString());
      let ruled: { status: IssueStatus; priority: IssuePriority } = first;
      expect(times(made), JSON.stringify(first)).toEqual(expected);

      for (let step = 0; step < 40; step += 1) {
        at += (1 + next(30)) * 3_600_000;
        const moment = new Date(at).toISOString();
        const kind = next(5);
        const moved = kind === 4;
        if (moved) project = 1 - project;
        const after = {
          status: kind <= 1 ? pick(STATUSES) : ruled.status,
          priority: kind === 2 || kind === 3 ? pick(PRIORITIES) : ruled.priority,
        };
        const row = await change(
          made.id,
          moved ? { projectId: projects[project]?.id, number: 1000 * (issueNumber + 1) + step } : after,
          moment,
        );
        expected = slaAfter(
          { ...ruled, ...expected },
          after,
          slaHoursOf(rules[project], after.priority),
          moment,
          moved,
        );
        expect(times(row), `issue ${issueNumber}, step ${step}: ${JSON.stringify([ruled, after, moved])}`).toEqual(
          expected,
        );
        ruled = after;
      }
    }
  });

  it('gives a snooze only to an issue in triage', async () => {
    const project = await ruledProject(RULES);
    const made = await createIssue(database.db, { projectId: project.id, status: 'triage' });
    const until = new Date('2027-01-05T09:00:00.000Z');
    const at = new Date().toISOString();
    expect((await change(made.id, { snoozedUntil: until }, at)).snoozedUntil).toEqual(until);
    expect((await change(made.id, { status: 'backlog' }, at)).snoozedUntil).toBeNull();
    expect((await change(made.id, { snoozedUntil: until }, at)).snoozedUntil).toBeNull();
  });

  it('gives a new team its triage and duplicate statuses', async () => {
    const made = await createTeam(database.db);
    const rows = await database.db.select().from(teamStatus).where(eq(teamStatus.teamId, made.id));
    expect(rows.map((row) => row.category).sort()).toEqual([...STATUSES].sort());
  });
});
