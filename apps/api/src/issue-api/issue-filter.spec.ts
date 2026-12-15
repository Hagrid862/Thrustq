import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  compileIssueFilter,
  type FilterableIssue,
  ISSUE_FILTER_VERSION,
  type IssueFilter,
  type IssueFilterCondition,
  type IssueFilterField,
  type IssueFilterOperator,
  issueFilterSchema,
  issuePageSchema,
  issuePrioritySchema,
  issueStatusSchema,
} from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { issue, issueLabel, project } from '../database/schema.js';
import { startApp } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssue,
  createLabel,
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
  let token: string;
  let memberToken: string;

  const ids = new Map<string, string>();
  const labelsOf = new Map<string, string[]>();
  let rows: (FilterableIssue & { id: string; title: string })[] = [];

  beforeAll(async () => {
    app = await startApp(database.url);
    const db = database.db;
    workspaceId = (await createWorkspace(db, { name: 'Filter workspace' })).id;
    owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    const team = await createTeam(db, { workspaceId, name: 'Filter team' });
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

    // 90 issues that cover every combination of what the filters look at, in a fixed order.
    const assignees = [null, ada, ben, owner];
    const labelSets = [[], [labels.bug], [labels.docs], [labels.bug, labels.docs], [labels.chore], []];
    for (let index = 0; index < 90; index++) {
      const created = await createIssue(db, {
        projectId: projects[index % 3] as string,
        creatorId: owner,
        title: `Filtered ${index}`,
        status: issueStatusSchema.options[index % 6],
        priority: issuePrioritySchema.options[(index * 7) % 5],
        assigneeId: assignees[(index * 5) % 4] ?? null,
      });
      const attached = labelSets[(index * 11) % labelSets.length] as string[];
      for (const labelId of attached) await db.insert(issueLabel).values({ issueId: created.id, labelId });
      labelsOf.set(created.id, attached);
      ids.set(created.title, created.id);
    }
    rows = (
      await db
        .select({
          id: issue.id,
          title: issue.title,
          status: issue.status,
          priority: issue.priority,
          assignee_id: issue.assigneeId,
          project_id: issue.projectId,
        })
        .from(issue)
        .innerJoin(project, eq(project.id, issue.projectId))
        .where(eq(project.workspaceId, workspaceId))
    ).map((row) => ({ ...row, status: row.status as FilterableIssue['status'], priority: row.priority as never }));
  });
  afterAll(() => app?.close());

  const get = (query: string, secret = token) =>
    request(app.getHttpServer())
      .get(`/api/workspaces/${workspaceId}/issues?${query}`)
      .set('Authorization', `Bearer ${secret}`);
  const asParam = (filter: unknown) => `filter=${encodeURIComponent(JSON.stringify(filter))}`;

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

  const expectedIds = (filter: IssueFilter) => {
    const keep = compileIssueFilter(filter);
    return rows
      .filter((row) => keep(row, (found) => labelsOf.get((found as unknown as { id: string }).id) ?? []))
      .map((row) => row.id);
  };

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
    };
    const fields = Object.keys(pools) as IssueFilterField[];
    const operators: IssueFilterOperator[] = ['is_any_of', 'is_none_of', 'is_empty', 'is_not_empty'];
    const conditions: IssueFilterCondition[] = [];
    for (let count = 1 + Math.floor(next() * 4); count > 0; count--) {
      const field = pick(fields);
      const op = pick(operators);
      conditions.push(
        (op === 'is_empty' || op === 'is_not_empty'
          ? { field, op }
          : { field, op, values: some(pools[field]) }) as IssueFilterCondition,
      );
    }
    return issueFilterSchema.parse({ version: ISSUE_FILTER_VERSION, match: pick(['all', 'any']), conditions });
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
      { version: ISSUE_FILTER_VERSION, match: 'any', conditions: [] },
      { version: ISSUE_FILTER_VERSION, match: 'all', conditions: [] },
    ];
    const next = random(428);
    const filters = [...fixed, ...Array.from({ length: 200 }, () => randomFilter(next))];

    let narrowing = 0;
    for (const filter of filters) {
      const expected = expectedIds(filter);
      const actual = await listed(asParam(filter));
      expect(sorted(actual), JSON.stringify(filter)).toEqual(sorted(expected));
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
        JSON.stringify({ version: 2, match: 'all', conditions: [{ field: 'cycle', op: 'is_empty' }] }),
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
});
