import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  compileIssueFilter,
  type FilterableIssue,
  ISSUE_FILTER_NESTED_VERSION,
  ISSUE_FILTER_RELATION_VALUES,
  ISSUE_FILTER_SLA_VALUES,
  ISSUE_FILTER_VERSION,
  type IssueFilter,
  type IssueFilterCondition,
  type IssueFilterContext,
  type IssueFilterField,
  type IssueFilterGroup,
  type IssueFilterOperator,
  type IssueFilterRelationValue,
  issueFilterClock,
  issueFilterSchema,
  issuePageSchema,
  issuePrioritySchema,
  issueStatusSchema,
  normalizeIssueFilter,
} from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { comment, cycle, issue, issueLabel, issueSubscription, project, teamStatus } from '../database/schema.js';
import { startApp } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createComment,
  createCycle,
  createIssue,
  createIssueRelation,
  createLabel,
  createMilestone,
  createProject,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';

// The `filter` parameter of the issue list (#428): the same filters v2 model as the web app (#420), turned into SQL.
// The parity test is the point: the API and the shared predicate (`compileIssueFilter`) must give the same issues.

describe.runIf(hasTestDatabase)('the filter parameter of the issue list', () => {
  vi.setConfig({ testTimeout: 60_000 });
  const database = setupTestDatabase();
  let app: INestApplication;
  let workspaceId: string;
  let owner: string;
  let ada: string;
  let ben: string;
  let projects: string[];
  let labels: { bug: string; docs: string; chore: string };
  let cycles: { now: string; next: string; old: string; elsewhere: string };
  let token: string;
  let memberToken: string;

  const ids = new Map<string, string>();
  const labelsOf = new Map<string, string[]>();
  const spans = new Map<string, { starts_on: string; ends_on: string }>();
  let teamId: string;
  let milestones: { one: string; two: string };
  /** The 90 issues' IDs, in the order they were made. */
  const made90: string[] = [];
  /** `[issue, type, related issue]`, as the table has them. */
  const relations: [string, 'blocks' | 'related' | 'duplicate_of', string][] = [];
  /** The time zones the filters below are read in: UTC, the two extremes of the world, and one with daylight saving. */
  const ZONES = ['UTC', 'Pacific/Kiritimati', 'Etc/GMT+12', 'Europe/Warsaw'] as const;
  const hours = (count: number) => new Date(Date.now() - count * 3_600_000);
  let rows: (FilterableIssue & { id: string; title: string })[] = [];
  /** The statuses of the team, and the issues the owner is subscribed to (#775). */
  let statusIds: string[] = [];
  const subscribedTo = new Set<string>();

  beforeAll(async () => {
    app = await startApp(database.url);
    const db = database.db;
    workspaceId = (await createWorkspace(db, { name: 'Filter workspace' })).id;
    owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    const team = await createTeam(db, { workspaceId, name: 'Filter team' });
    teamId = team.id;
    ada = (await createTeamMember(db, { teamId: team.id })).userId;
    ben = (await createTeamMember(db, { teamId: team.id })).userId;
    projects = [
      team.defaultProjectId,
      (await createProject(db, { teamId: team.id, prefix: 'FIA' })).id,
      (await createProject(db, { teamId: team.id, prefix: 'FIB' })).id,
    ];
    labels = {
      bug: (await createLabel(db, { workspaceId, name: 'Bug' })).id,
      docs: (await createLabel(db, { workspaceId, name: 'Docs' })).id,
      chore: (await createLabel(db, { workspaceId, name: 'Chore' })).id,
    };
    const service = app.get(ApiTokenService);
    token = (await service.create(owner, { name: 'owner', scope: 'read', expiresInDays: 30 })).secret;
    memberToken = (await service.create(ada, { name: 'ada', scope: 'read', expiresInDays: 30 })).secret;

    // Cycles (#433): one running now (UTC), one that has not started, one that is over, and one of another team.
    const today = issueFilterClock(new Date(), 'UTC').utcToday;
    const shifted = (days: number) =>
      new Date(Date.parse(`${today}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
    const other = await createTeam(db, { workspaceId, name: 'Other team' });
    const made = {
      old: await createCycle(db, { teamId: team.id, startsOn: shifted(-30), endsOn: shifted(-17) }),
      now: await createCycle(db, { teamId: team.id, startsOn: shifted(-3), endsOn: shifted(10) }),
      next: await createCycle(db, { teamId: team.id, startsOn: shifted(11), endsOn: shifted(24) }),
      elsewhere: await createCycle(db, { teamId: other.id, startsOn: shifted(-3), endsOn: shifted(10) }),
    };
    cycles = { old: made.old.id, now: made.now.id, next: made.next.id, elsewhere: made.elsewhere.id };
    for (const row of Object.values(made)) spans.set(row.id, { starts_on: row.startsOn, ends_on: row.endsOn });

    milestones = {
      one: (await createMilestone(db, { projectId: projects[0] as string, name: 'One' })).id,
      two: (await createMilestone(db, { projectId: projects[1] as string, name: 'Two' })).id,
    };

    // 90 issues that cover every combination of what the filters look at, in a fixed order.
    const assignees = [null, ada, ben, owner];
    const creators = [owner, ada, ben];
    const cycleOf = [null, null, cycles.now, cycles.next, cycles.old, cycles.now];
    // From two days in the future to ten days back, so "today" in every zone and the week's edges are among them.
    const ageHours = [1, 5, 23, 25, 47, 24 * 6, 24 * 8, 24 * 20, 24 * 40, 3];
    const labelSets = [[], [labels.bug], [labels.docs], [labels.bug, labels.docs], [labels.chore], []];
    for (let index = 0; index < 90; index++) {
      const created = await createIssue(db, {
        projectId: projects[index % 3] as string,
        creatorId: creators[(index * 7) % 3] as string,
        dueDate: index % 5 === 4 ? null : shifted(((index * 3) % 17) - 5),
        cycleId: cycleOf[(index * 5) % cycleOf.length] ?? null,
        createdAt: hours(ageHours[(index * 3) % ageHours.length] as number),
        updatedAt: hours(ageHours[(index * 7) % ageHours.length] as number),
        title: `Filtered ${index}`,
        milestoneId: index % 3 === 0 && index % 2 === 0 ? milestones.one : index % 9 === 1 ? milestones.two : null,
        parentId: index >= 6 && index % 7 === 3 ? (made90[index % 3] as string) : null,
        // Accents, the characters `like` reads as its own, only whitespace and nothing.
        description: ['Żółw alpha 50%', 'a_b beta \\ path', '', ' \n\t', 'gamma'][index % 5] as string,
        estimate: [null, 1, 2, 3, 5, 8][(index * 5) % 6] ?? null,
        status: issueStatusSchema.options[index % 6],
        priority: issuePrioritySchema.options[(index * 7) % 5],
        assigneeId: assignees[(index * 5) % 4] ?? null,
      });
      const attached = labelSets[(index * 11) % labelSets.length] as string[];
      for (const labelId of attached) await db.insert(issueLabel).values({ issueId: created.id, labelId });
      labelsOf.set(created.id, attached);
      ids.set(created.title, created.id);
      made90.push(created.id);
    }
    // Every kind of relation, with open and closed issues on either end.
    for (let index = 0; index < 30; index++) {
      const type = (['blocks', 'related', 'duplicate_of'] as const)[index % 3] as 'blocks' | 'related' | 'duplicate_of';
      const pair = [made90[index * 2] as string, made90[(index * 7 + 11) % 90] as string];
      if (pair[0] === pair[1]) continue;
      const [from, to] = (type === 'related' ? pair.toSorted() : pair) as [string, string];
      if (relations.some(([a, t, b]) => a === from && t === type && b === to)) continue;
      await createIssueRelation(db, { issueId: from, relatedIssueId: to, type, createdBy: owner, workspaceId });
      relations.push([from, type, to]);
    }
    // Comments and manual choices of the owner, over issues they made, were given and have nothing to do with.
    for (let index = 0; index < 90; index += 4) {
      const issueId = made90[index] as string;
      if (index % 8 === 0) await createComment(db, { issueId, authorId: owner, body: 'Mine' });
      if (index % 12 === 0 || index % 12 === 4) {
        await db.insert(issueSubscription).values({ issueId, userId: owner, subscribed: index % 12 === 0 });
      }
    }
    // The trigger stamped the Done ones with now: spread them over the windows.
    for (const [index, issueId] of made90.entries()) {
      await db
        .update(issue)
        .set({ completedAt: hours(ageHours[(index * 9) % ageHours.length] as number) })
        .where(and(eq(issue.id, issueId), eq(issue.status, 'done')));
    }
    // SLAs (#810), away from every edge of a state: none, running on track, at risk (by the day and by the quarter),
    // breached, met and missed. `[started hours ago, due in hours, finished hours ago]`.
    const clocks = [
      null,
      [1, 100, null],
      [100, 2, null],
      [9, 1, null],
      [1, 9, null],
      [50, -5, null],
      [50, -5, 10],
      [50, -10, 5],
    ] as const;
    for (const [index, issueId] of made90.entries()) {
      const sla = clocks[(index * 3) % clocks.length];
      await db
        .update(issue)
        .set({
          slaStartedAt: sla ? hours(sla[0]) : null,
          slaBreachesAt: sla ? hours(-sla[1]) : null,
          slaCompletedAt: sla && sla[2] !== null ? hours(sla[2]) : null,
        })
        .where(eq(issue.id, issueId));
    }
    statusIds = (await db.select({ id: teamStatus.id }).from(teamStatus).where(eq(teamStatus.teamId, team.id))).map(
      (row) => row.id,
    );
    rows = (
      await db
        .select({
          id: issue.id,
          title: issue.title,
          status: issue.status,
          priority: issue.priority,
          assignee_id: issue.assigneeId,
          project_id: issue.projectId,
          creator_id: issue.creatorId,
          due_date: issue.dueDate,
          cycle_id: issue.cycleId,
          created_at: issue.createdAt,
          updated_at: issue.updatedAt,
          milestone_id: issue.milestoneId,
          parent_id: issue.parentId,
          status_id: issue.statusId,
          estimate: issue.estimate,
          description: issue.description,
          completed_at: issue.completedAt,
          sla_started_at: issue.slaStartedAt,
          sla_breaches_at: issue.slaBreachesAt,
          sla_completed_at: issue.slaCompletedAt,
        })
        .from(issue)
        .innerJoin(project, eq(project.id, issue.projectId))
        .where(eq(project.workspaceId, workspaceId))
    ).map((row) => ({
      ...row,
      status: row.status as FilterableIssue['status'],
      priority: row.priority as never,
      created_at: row.created_at.toISOString(),
      updated_at: row.updated_at.toISOString(),
      completed_at: row.completed_at?.toISOString() ?? null,
      sla_started_at: row.sla_started_at?.toISOString() ?? null,
      sla_breaches_at: row.sla_breaches_at?.toISOString() ?? null,
      sla_completed_at: row.sla_completed_at?.toISOString() ?? null,
    }));
    // The rule of the Subscribe button (`lib/notification/subscription.ts` in the web app), over the rows made here.
    const choices = await db.select().from(issueSubscription).where(eq(issueSubscription.userId, owner));
    const commented = new Set(
      (await db.select({ issueId: comment.issueId }).from(comment).where(eq(comment.authorId, owner))).map(
        (row) => row.issueId,
      ),
    );
    for (const row of rows) {
      const choice = choices.find((item) => item.issueId === row.id);
      if (choice?.subscribed ?? (row.creator_id === owner || row.assignee_id === owner || commented.has(row.id))) {
        subscribedTo.add(row.id);
      }
    }
  });
  afterAll(() => app?.close());

  const get = (query: string, secret = token) =>
    request(app.getHttpServer())
      .get(`/api/workspaces/${workspaceId}/issues?${query}`)
      .set('Authorization', `Bearer ${secret}`);
  const asParam = (filter: unknown, zone?: string) =>
    `filter=${encodeURIComponent(JSON.stringify(filter))}${zone ? `&time_zone=${encodeURIComponent(zone)}` : ''}`;

  /** Every id the API lists for a query, over all its pages. */
  async function listed(query: string, secret = token): Promise<string[]> {
    const found: string[] = [];
    let cursor: string | null = null;
    do {
      const response = await get(`${query}&limit=100${cursor ? `&cursor=${cursor}` : ''}`, secret);
      expect(response.status, `${query}: ${JSON.stringify(response.body)}`).toBe(200);
      const page = issuePageSchema.parse(response.body);
      found.push(...page.items.map((item) => item.id));
      cursor = page.next_cursor;
    } while (cursor);
    return found;
  }

  /** What `relation` means, over the rows the test made: the same words as the filter's definition. */
  function hasRelation(found: FilterableIssue, value: IssueFilterRelationValue): boolean {
    const open = (id: string) => !['done', 'canceled'].includes(rows.find((row) => row.id === id)?.status ?? 'done');
    const id = found.id as string;
    switch (value) {
      case 'blocked':
        return relations.some(([from, type, to]) => type === 'blocks' && to === id && open(from));
      case 'blocking':
        return open(id) && relations.some(([from, type, to]) => type === 'blocks' && from === id && open(to));
      case 'related':
        return relations.some(([from, type, to]) => type === 'related' && (from === id || to === id));
      case 'duplicate':
        return relations.some(([from, type]) => type === 'duplicate_of' && from === id);
      case 'has_sub_issues':
        return rows.some((row) => row.parent_id === id);
    }
  }

  const expectedIds = (filter: IssueFilter, zone = 'UTC') => {
    // The clock of the request: "now" is read here a moment after the server read it, and the data keeps hours away
    // from every window's edge, so the two agree.
    const context: IssueFilterContext = {
      clock: issueFilterClock(new Date(), zone),
      cycleOf: (id) => spans.get(id),
      // Every project of the 90 issues is the team's.
      teamOf: () => teamId,
      hasRelation,
      isSubscribed: (found) => subscribedTo.has(found.id as string),
    };
    const keep = compileIssueFilter(filter, context);
    return rows
      .filter((row) => keep(row, (found) => labelsOf.get((found as unknown as { id: string }).id) ?? []))
      .map((row) => row.id);
  };

  /** A day, so many days from today (UTC): the ends of the date ranges. */
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  // A small, deterministic random: the filters below are the same on every run.
  const random = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  function randomFilter(next: () => number): IssueFilter {
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
    const some = <T>(list: readonly T[]): T[] => {
      const taken = list.filter(() => next() < 0.4);
      return taken.length > 0 ? taken : [pick(list)];
    };
    const pools: Record<Exclude<IssueFilterField, never>, readonly (string | null)[]> = {
      status: issueStatusSchema.options,
      priority: issuePrioritySchema.options,
      label: [labels.bug, labels.docs, labels.chore, randomUUID()],
      assignee: [null, ada, ben, owner, randomUUID()],
      project: [...projects, randomUUID()],
      creator: [ada, ben, owner, randomUUID()],
      cycle: ['current', 'upcoming', cycles.now, cycles.next, cycles.old, cycles.elsewhere, randomUUID()],
      due_date: ['overdue', 'due_this_week', `${day(-2)}..${day(3)}`, `..${day(0)}`, `${day(5)}..`],
      created: ['last_24h', 'last_7d', 'last_30d', `${day(-9)}..${day(-2)}`, `${day(-1)}..`],
      updated: ['last_24h', 'last_7d', 'last_30d', `..${day(-7)}`, `${day(0)}..${day(0)}`],
      team: [teamId, randomUUID()],
      milestone: [milestones.one, milestones.two, randomUUID()],
      parent: [...made90.slice(0, 3), randomUUID()],
      relation: ISSUE_FILTER_RELATION_VALUES,
      team_status: [...statusIds, randomUUID()],
      estimate: ['1', '2', '3', '5', '8', '13'],
      subscriber: ['me'],
      content: ['zolw', 'ŻÓŁW', '50%', 'a_b', '\\ path', 'filtered 1', 'GAMMA', '%', '_', 'nothing-here'],
      completed: ['last_24h', 'last_7d', 'last_30d', `..${day(-7)}`, `${day(-1)}..`],
      sla: ISSUE_FILTER_SLA_VALUES,
    };
    const fields = Object.keys(pools) as IssueFilterField[];
    const operators: IssueFilterOperator[] = ['is_any_of', 'is_none_of', 'is_empty', 'is_not_empty'];
    const condition = (): IssueFilterCondition => {
      const field = pick(fields);
      const op = pick(operators);
      return (
        op === 'is_empty' || op === 'is_not_empty' ? { field, op } : { field, op, values: some(pools[field]) }
      ) as IssueFilterCondition;
    };
    const group = (depth: number): IssueFilterGroup => ({
      match: pick(['all', 'any']),
      conditions: Array.from({ length: 1 + Math.floor(next() * (depth === 0 ? 4 : 2)) }, condition),
      ...(depth < 2 && next() < 0.3 ? { groups: [group(depth + 1)] } : {}),
    });
    return issueFilterSchema.parse(normalizeIssueFilter(group(0)));
  }

  const sorted = (list: readonly string[]) => [...list].sort();

  it('lists the same issues as the shared predicate, for every kind of condition and for 200 random filters', async () => {
    const one = (condition: IssueFilterCondition, match: 'all' | 'any' = 'all'): IssueFilter => ({
      version: ISSUE_FILTER_VERSION,
      match,
      conditions: [condition],
    });
    const none = randomUUID();
    const fixed: IssueFilter[] = [
      one({ field: 'status', op: 'is_any_of', values: ['todo', 'in_progress'] }),
      one({ field: 'status', op: 'is_none_of', values: ['done', 'canceled'] }),
      one({ field: 'status', op: 'is_empty' }),
      one({ field: 'status', op: 'is_not_empty' }),
      one({ field: 'priority', op: 'is_any_of', values: ['urgent'] }),
      one({ field: 'priority', op: 'is_none_of', values: ['none', 'low'] }),
      one({ field: 'priority', op: 'is_empty' }),
      one({ field: 'label', op: 'is_any_of', values: [labels.bug, labels.chore] }),
      one({ field: 'label', op: 'is_none_of', values: [labels.bug] }),
      one({ field: 'label', op: 'is_empty' }),
      one({ field: 'label', op: 'is_not_empty' }),
      one({ field: 'assignee', op: 'is_any_of', values: [null] }),
      one({ field: 'assignee', op: 'is_any_of', values: [null, ada] }),
      one({ field: 'assignee', op: 'is_any_of', values: [ben] }),
      one({ field: 'assignee', op: 'is_none_of', values: [ada] }),
      one({ field: 'assignee', op: 'is_none_of', values: [null] }),
      one({ field: 'assignee', op: 'is_none_of', values: [null, ada] }),
      one({ field: 'assignee', op: 'is_empty' }),
      one({ field: 'assignee', op: 'is_not_empty' }),
      one({ field: 'project', op: 'is_any_of', values: [projects[1] as string, none] }),
      one({ field: 'project', op: 'is_none_of', values: [projects[0] as string] }),
      one({ field: 'project', op: 'is_empty' }),
      one({ field: 'project', op: 'is_not_empty' }),
      // #433: the creator, the cycle, the due date, created and updated.
      one({ field: 'creator', op: 'is_any_of', values: [ada, ben] }),
      one({ field: 'creator', op: 'is_none_of', values: [owner] }),
      one({ field: 'creator', op: 'is_empty' }),
      one({ field: 'creator', op: 'is_not_empty' }),
      one({ field: 'cycle', op: 'is_any_of', values: ['current'] }),
      one({ field: 'cycle', op: 'is_any_of', values: ['upcoming'] }),
      one({ field: 'cycle', op: 'is_any_of', values: ['current', 'upcoming', cycles.old] }),
      one({ field: 'cycle', op: 'is_any_of', values: [cycles.now, none] }),
      one({ field: 'cycle', op: 'is_none_of', values: ['current'] }),
      one({ field: 'cycle', op: 'is_none_of', values: [cycles.next, cycles.old] }),
      one({ field: 'cycle', op: 'is_empty' }),
      one({ field: 'cycle', op: 'is_not_empty' }),
      one({ field: 'due_date', op: 'is_any_of', values: ['overdue'] }),
      one({ field: 'due_date', op: 'is_any_of', values: ['due_this_week'] }),
      one({ field: 'due_date', op: 'is_any_of', values: ['overdue', 'due_this_week'] }),
      one({ field: 'due_date', op: 'is_none_of', values: ['overdue'] }),
      one({ field: 'due_date', op: 'is_empty' }),
      one({ field: 'due_date', op: 'is_not_empty' }),
      one({ field: 'created', op: 'is_any_of', values: ['last_24h'] }),
      one({ field: 'created', op: 'is_any_of', values: ['last_7d'] }),
      one({ field: 'created', op: 'is_none_of', values: ['last_30d'] }),
      one({ field: 'created', op: 'is_empty' }),
      one({ field: 'updated', op: 'is_any_of', values: ['last_24h', 'last_30d'] }),
      one({ field: 'updated', op: 'is_none_of', values: ['last_7d'] }),
      one({ field: 'updated', op: 'is_not_empty' }),
      // "No label or label Bug", and "my issues that are not Done".
      {
        version: ISSUE_FILTER_VERSION,
        match: 'any',
        conditions: [
          { field: 'label', op: 'is_empty' },
          { field: 'label', op: 'is_any_of', values: [labels.bug] },
        ],
      },
      {
        version: ISSUE_FILTER_VERSION,
        match: 'all',
        conditions: [
          { field: 'assignee', op: 'is_any_of', values: [ada] },
          { field: 'status', op: 'is_none_of', values: ['done'] },
        ],
      },
      // #706: date ranges, the team, the milestone, the parent, the relations and groups.
      ...(
        [
          { field: 'due_date', op: 'is_any_of', values: [`${day(-2)}..${day(3)}`] },
          { field: 'due_date', op: 'is_none_of', values: [`..${day(0)}`, 'due_this_week'] },
          { field: 'created', op: 'is_any_of', values: [`${day(-9)}..${day(-2)}`] },
          { field: 'created', op: 'is_none_of', values: [`${day(-1)}..`] },
          { field: 'updated', op: 'is_any_of', values: [`..${day(-7)}`, 'last_24h'] },
          { field: 'team', op: 'is_any_of', values: [teamId] },
          { field: 'team', op: 'is_none_of', values: [teamId] },
          { field: 'team', op: 'is_empty' },
          { field: 'milestone', op: 'is_any_of', values: [milestones.one] },
          { field: 'milestone', op: 'is_none_of', values: [milestones.one, milestones.two] },
          { field: 'milestone', op: 'is_empty' },
          { field: 'parent', op: 'is_any_of', values: [made90[0] as string] },
          { field: 'parent', op: 'is_not_empty' },
          ...ISSUE_FILTER_RELATION_VALUES.map((value) => ({
            field: 'relation' as const,
            op: 'is_any_of' as const,
            values: [value],
          })),
          { field: 'relation', op: 'is_none_of', values: ['blocked', 'blocking'] },
          { field: 'relation', op: 'is_empty' },
          { field: 'relation', op: 'is_not_empty' },
          // #775: the team status, the estimate, the subscriber, the content and the completion date.
          { field: 'team_status', op: 'is_any_of', values: statusIds.slice(0, 2) },
          { field: 'team_status', op: 'is_none_of', values: statusIds.slice(0, 2) },
          { field: 'team_status', op: 'is_empty' },
          { field: 'estimate', op: 'is_any_of', values: ['1', '8'] },
          { field: 'estimate', op: 'is_none_of', values: ['1', '8'] },
          { field: 'estimate', op: 'is_empty' },
          { field: 'estimate', op: 'is_not_empty' },
          { field: 'subscriber', op: 'is_any_of', values: ['me'] },
          { field: 'subscriber', op: 'is_none_of', values: ['me'] },
          { field: 'subscriber', op: 'is_empty' },
          { field: 'content', op: 'is_any_of', values: ['zolw'] },
          { field: 'content', op: 'is_any_of', values: ['50%', 'a_b'] },
          { field: 'content', op: 'is_any_of', values: ['%'] },
          { field: 'content', op: 'is_none_of', values: ['ŻÓŁW', '\\ path'] },
          { field: 'content', op: 'is_empty' },
          { field: 'content', op: 'is_not_empty' },
          { field: 'completed', op: 'is_any_of', values: ['last_7d'] },
          { field: 'completed', op: 'is_none_of', values: ['last_7d'] },
          { field: 'completed', op: 'is_any_of', values: [`${day(-9)}..${day(-2)}`] },
          { field: 'completed', op: 'is_empty' },
          { field: 'completed', op: 'is_not_empty' },
          // #810: the states of the SLA.
          ...ISSUE_FILTER_SLA_VALUES.map((value) => ({
            field: 'sla' as const,
            op: 'is_any_of' as const,
            values: [value],
          })),
          { field: 'sla', op: 'is_none_of', values: ['breached', 'missed'] },
          { field: 'sla', op: 'is_empty' },
          { field: 'sla', op: 'is_not_empty' },
        ] satisfies IssueFilterCondition[]
      ).map(
        (condition): IssueFilter => ({ version: ISSUE_FILTER_NESTED_VERSION, match: 'all', conditions: [condition] }),
      ),
      // Not Done, and either urgent or (unassigned and overdue).
      {
        version: ISSUE_FILTER_NESTED_VERSION,
        match: 'all',
        conditions: [{ field: 'status', op: 'is_none_of', values: ['done'] }],
        groups: [
          {
            match: 'any',
            conditions: [{ field: 'priority', op: 'is_any_of', values: ['urgent'] }],
            groups: [
              {
                match: 'all',
                conditions: [
                  { field: 'assignee', op: 'is_empty' },
                  { field: 'due_date', op: 'is_any_of', values: ['overdue'] },
                ],
              },
            ],
          },
        ],
      },
      { version: ISSUE_FILTER_VERSION, match: 'any', conditions: [] },
      { version: ISSUE_FILTER_VERSION, match: 'all', conditions: [] },
    ];
    const next = random(428);
    const filters = [...fixed, ...Array.from({ length: 200 }, () => randomFilter(next))];

    let narrowing = 0;
    for (const [index, filter] of filters.entries()) {
      // Every filter in one of the zones, in turn: a date that is "overdue" in one is not in another.
      const zone = ZONES[index % ZONES.length] as string;
      const expected = expectedIds(filter, zone);
      const actual = await listed(asParam(filter, zone));
      expect(sorted(actual), `${zone} ${JSON.stringify(filter)}`).toEqual(sorted(expected));
      expect(new Set(actual).size, 'no issue twice').toBe(actual.length);
      if (expected.length > 0 && expected.length < rows.length) narrowing++;
    }
    // The comparison must not be an empty one: most filters keep some issues and drop others.
    expect(narrowing).toBeGreaterThan(filters.length / 2);
    expect(rows).toHaveLength(90);
  });

  it('answers a member the same way, narrowed to what they may see, and pages with a cursor under a filter', async () => {
    const filter: IssueFilter = {
      version: ISSUE_FILTER_VERSION,
      match: 'any',
      conditions: [
        { field: 'label', op: 'is_empty' },
        { field: 'priority', op: 'is_any_of', values: ['urgent', 'high'] },
      ],
    };
    const expected = expectedIds(filter);
    expect(sorted(await listed(asParam(filter), memberToken))).toEqual(sorted(expected));
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const response = await get(`${asParam(filter)}&limit=7${cursor ? `&cursor=${cursor}` : ''}`);
      expect(response.status).toBe(200);
      const page = issuePageSchema.parse(response.body);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.next_cursor;
    } while (cursor);
    expect(sorted(seen)).toEqual(sorted(expected));
    expect(new Set(seen).size).toBe(expected.length);
  });

  it('is joined with the other parameters by AND: my issues that are not Done, and no label or label Bug', async () => {
    const notDone: IssueFilter = {
      version: ISSUE_FILTER_VERSION,
      match: 'all',
      conditions: [{ field: 'status', op: 'is_none_of', values: ['done'] }],
    };
    const mineNotDone = rows.filter((row) => row.assignee_id === ada && row.status !== 'done').map((row) => row.id);
    expect(mineNotDone.length).toBeGreaterThan(0);
    expect(sorted(await listed(`assignee_id=me&${asParam(notDone)}`, memberToken))).toEqual(sorted(mineNotDone));

    const noLabelOrBug: IssueFilter = {
      version: ISSUE_FILTER_VERSION,
      match: 'any',
      conditions: [
        { field: 'label', op: 'is_empty' },
        { field: 'label', op: 'is_any_of', values: [labels.bug] },
      ],
    };
    const wanted = rows
      .filter((row) => {
        const own = labelsOf.get(row.id) ?? [];
        return (own.length === 0 || own.includes(labels.bug)) && row.project_id === projects[1];
      })
      .map((row) => row.id);
    expect(sorted(await listed(`project_id=${projects[1]}&${asParam(noLabelOrBug)}`))).toEqual(sorted(wanted));
    // With a text query too.
    const titled = await listed(`q=filtered&${asParam(noLabelOrBug)}`);
    expect(sorted(titled)).toEqual(sorted(expectedIds(noLabelOrBug)));
  });

  it('is 400 with what is wrong for a filter that is not JSON, not a filter v2, or too long, and 200 for the empty one', async () => {
    const bad: [string, string][] = [
      ['not json', 'Must be JSON'],
      [JSON.stringify({ match: 'all', conditions: [] }), 'Not a valid filter'],
      [JSON.stringify({ version: 1, match: 'all', conditions: [] }), 'Not a valid filter'],
      [
        JSON.stringify({ version: 2, match: 'all', conditions: [{ field: 'status', op: 'is_any_of', values: [] }] }),
        'conditions.0',
      ],
      [
        JSON.stringify({
          version: 2,
          match: 'all',
          conditions: [{ field: 'status', op: 'is_any_of', values: ['nope'] }],
        }),
        'Not a valid filter',
      ],
      [
        JSON.stringify({
          version: 2,
          match: 'all',
          conditions: [{ field: 'status', op: 'is_empty', values: ['todo'] }],
        }),
        'Not a valid filter',
      ],
      [
        JSON.stringify({ version: 2, match: 'all', conditions: [{ field: 'estimate', op: 'is_empty' }] }),
        'Not a valid filter',
      ],
      [JSON.stringify({ version: 2, match: 'some', conditions: [] }), 'Not a valid filter'],
      [JSON.stringify({ version: 2, match: 'all', conditions: [], extra: 1 }), 'Not a valid filter'],
      [
        JSON.stringify({
          version: 2,
          match: 'all',
          conditions: [{ field: 'assignee', op: 'is_any_of', values: ['me'] }],
        }),
        'Not a valid filter',
      ],
      [
        JSON.stringify({ version: 2, match: 'all', conditions: [{ field: 'milestone', op: 'is_empty' }] }),
        'Not a valid filter',
      ],
      [
        JSON.stringify({
          version: 3,
          match: 'all',
          conditions: [{ field: 'due_date', op: 'is_any_of', values: ['2026-02-30..'] }],
        }),
        'Not a valid filter',
      ],
      [
        JSON.stringify({
          version: 3,
          match: 'all',
          conditions: [],
          groups: [{ match: 'all', conditions: [], groups: [{ match: 'all', conditions: [], groups: [] }] }],
        }),
        'Not a valid filter',
      ],
      ['x'.repeat(8001), '8000'],
    ];
    for (const [text, message] of bad) {
      const response = await get(`filter=${encodeURIComponent(text)}`);
      expect(response.status, text).toBe(400);
      expect(response.body.code).toBe('validation_failed');
      expect(JSON.stringify(response.body.issues), text).toContain(message);
    }
    expect((await get('filter=')).status).toBe(400);
    const empty = await get(asParam({ version: 2, match: 'all', conditions: [] }));
    expect(empty.status).toBe(200);
  });

  it('reads "overdue" and "due this week" on the calendar of the time_zone, UTC without one', async () => {
    const overdue = asParam({
      version: ISSUE_FILTER_VERSION,
      match: 'all',
      conditions: [{ field: 'due_date', op: 'is_any_of', values: ['overdue'] }],
    });
    const parsed = (query: string) => query.split('&')[0] as string;
    const inZone = async (zone?: string) =>
      sorted(await listed(zone ? `${parsed(overdue)}&time_zone=${encodeURIComponent(zone)}` : overdue));
    // The two ends of the world are one or two calendar days apart at any instant, so their overdue issues differ.
    const ahead = await inZone('Pacific/Kiritimati');
    const behind = await inZone('Etc/GMT+12');
    expect(ahead.length).toBeGreaterThan(behind.length);
    expect(await inZone()).toEqual(await inZone('UTC'));
    for (const zone of ZONES) {
      const expected = expectedIds(JSON.parse(decodeURIComponent(parsed(overdue).slice('filter='.length))), zone);
      expect(await inZone(zone), zone).toEqual(sorted(expected));
    }
    // The windows are instants and the cycles are UTC days: no time zone moves them.
    const age = asParam({
      version: ISSUE_FILTER_VERSION,
      match: 'all',
      conditions: [
        { field: 'created', op: 'is_any_of', values: ['last_7d'] },
        { field: 'cycle', op: 'is_any_of', values: ['current'] },
      ],
    });
    expect(sorted(await listed(`${age}&time_zone=Pacific/Kiritimati`))).toEqual(
      sorted(await listed(`${age}&time_zone=Etc/GMT%2B12`)),
    );
  });

  it('is 400 for a time_zone that is not an IANA name', async () => {
    for (const zone of ['Mars/Olympus', 'UTC+2', '']) {
      const response = await get(`time_zone=${encodeURIComponent(zone)}`);
      expect(response.status, zone).toBe(400);
      expect(response.body.code).toBe('validation_failed');
    }
    expect((await get('time_zone=Europe%2FWarsaw')).status).toBe(200);
  });

  // Last: it adds an issue the other tests' counts don't expect.
  it('does not match a cycle of another team, whether named by its id or by "current"', async () => {
    const db = database.db;
    // Not a state P2 allows, but a left-over one is possible, and the list must not show an issue by a cycle that is not its team's.
    const stray = await createIssue(db, {
      projectId: projects[0] as string,
      creatorId: owner,
      title: 'Filtered stray',
      cycleId: cycles.elsewhere,
    });
    for (const values of [[cycles.elsewhere], ['current']]) {
      const filter: IssueFilter = {
        version: ISSUE_FILTER_VERSION,
        match: 'all',
        conditions: [{ field: 'cycle', op: 'is_any_of', values }],
      };
      expect(await listed(asParam(filter))).not.toContain(stray.id);
      expect(await listed(asParam(filter), memberToken)).not.toContain(stray.id);
    }
    // And the cycle it names is not lost to the filter on a cycle of its own team.
    expect(cycles.now).not.toBe(cycles.elsewhere);
    expect(await db.select().from(cycle)).not.toHaveLength(0);
  });

  // Last too: it adds issues in a project the member can't see.
  it('does not count a blocker the person cannot see', async () => {
    const db = database.db;
    const hiddenTeam = await createTeam(db, { workspaceId, name: 'Hidden team' });
    const target = await createIssue(db, { projectId: projects[0] as string, creatorId: owner, title: 'Seen' });
    const hidden = { projectId: hiddenTeam.defaultProjectId, creatorId: owner, status: 'todo' as const };
    const blocker = await createIssue(db, { ...hidden, title: 'Hidden blocker' });
    await createIssueRelation(db, {
      issueId: blocker.id,
      relatedIssueId: target.id,
      type: 'blocks',
      createdBy: owner,
      workspaceId,
    });
    const filter = asParam({
      version: ISSUE_FILTER_NESTED_VERSION,
      match: 'all',
      conditions: [{ field: 'relation', op: 'is_any_of', values: ['blocked'] }],
    });
    expect(await listed(filter)).toContain(target.id);
    expect(await listed(filter, memberToken)).not.toContain(target.id);
  });

  it('does not count a blocker or a sub-issue that is in the trash', async () => {
    const db = database.db;
    const own = { projectId: projects[0] as string, creatorId: owner, status: 'todo' as const };
    const target = await createIssue(db, { ...own, title: 'Target' });
    const trashed = { ...own, deletedAt: new Date(), deletedBy: owner };
    const blocker = await createIssue(db, { ...trashed, title: 'Trashed blocker' });
    await createIssue(db, { ...trashed, parentId: target.id, title: 'Trashed sub-issue' });
    await createIssueRelation(db, {
      issueId: blocker.id,
      relatedIssueId: target.id,
      type: 'blocks',
      createdBy: owner,
      workspaceId,
    });
    for (const value of ['blocked', 'has_sub_issues']) {
      const filter = asParam({
        version: ISSUE_FILTER_NESTED_VERSION,
        match: 'all',
        conditions: [{ field: 'relation', op: 'is_any_of', values: [value] }],
      });
      expect(await listed(filter), value).not.toContain(target.id);
    }
  });
});
