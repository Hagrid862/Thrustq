import { randomUUID } from 'node:crypto';
import { type IssueListQuery, issuePrioritySchema, type PushRequest, SYNC_PROTOCOL_VERSION } from '@thrustq/shared';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Config } from '../config/config.js';
import { IssueReader } from '../issue-api/issue-reader.service.js';
import { NotificationReader } from '../issue-api/notification-reader.service.js';
import { PermissionService } from '../permission/permission.service.js';
import { PushService } from '../sync/push.service.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssue,
  createNotification,
  createProject,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { Database } from './database.js';
import type { Issue, Notification } from './schema.js';

// The page order of the issue list and of the Inbox, and the push's ownership check (#608): that each reads through
// its index, and that the pages come in the same order as before.

interface PlanNode {
  'Node Type': string;
  'Index Name'?: string;
  'Index Cond'?: string;
  'Shared Hit Blocks': number;
  'Shared Read Blocks': number;
  Plans?: PlanNode[];
}

const nodes = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(nodes)];

describe.runIf(hasTestDatabase)('page order and ownership indexes', () => {
  const testDatabase = setupTestDatabase();
  let database: Database;
  let explainPool: pg.Pool;
  let issues: IssueReader;
  let inbox: NotificationReader;
  let push: PushService;
  let workspaceId: string;
  let owner: string;
  let member: string;
  let loner: string;
  /** Two clients, each with results of one person: of the lower user ID and of the higher. */
  const clients = { low: randomUUID(), high: randomUUID() };

  beforeAll(async () => {
    const db = testDatabase.db;
    explainPool = testDatabase.openPool(1);
    database = new Database({ DATABASE_URL: testDatabase.url } as Config);
    const permissions = new PermissionService();
    issues = new IssueReader(database, permissions);
    inbox = new NotificationReader(database, permissions);
    push = new PushService(database, permissions, { now: () => new Date() });

    workspaceId = (await createWorkspace(db)).id;
    owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    const team = await createTeam(db, { workspaceId });
    member = (await createTeamMember(db, { teamId: team.id })).userId;
    // Many projects, so that reading the person's projects and sorting their issues is a plan Postgres can pick.
    const projects: string[] = [];
    for (let index = 0; index < 40; index++) projects.push((await createProject(db, { teamId: team.id })).id);
    const tiny = await createTeam(db, { workspaceId });
    loner = (await createTeamMember(db, { teamId: tiny.id })).userId;

    // 20,000 issues, then 10 older than all of them in a project that only `loner` and the owner see. As in real data,
    // few have a priority or a due date, so most sit in the last group of those two sorts.
    await db.execute(sql`
      insert into issue (project_id, number, title, creator_id, priority, due_date, created_at, updated_at)
      select (${sql.param(projects)}::uuid[])[1 + g % 40], g, 'Bulk ' || g, ${owner}::uuid,
        case when g % 10 = 0 then (${sql.param(issuePrioritySchema.options)}::text[])[1 + g / 10 % 4] else 'none' end,
        case when g % 100 = 0 then date '2030-01-01' + g % 200 end,
        timestamptz '2030-01-01' + g * interval '1 minute', timestamptz '2030-01-01' + g * interval '1 minute'
      from generate_series(1, 20000) as g`);
    await db.execute(sql`
      insert into issue (project_id, number, title, creator_id, created_at, updated_at)
      select ${tiny.defaultProjectId}::uuid, g, 'Tiny ' || g, ${owner}::uuid,
        timestamptz '2020-01-01' + g * interval '1 day', timestamptz '2020-01-01' + g * interval '1 day'
      from generate_series(1, 10) as g`);
    // 10,000 notifications of `member`, four in five read.
    await db.execute(sql`
      insert into notification (workspace_id, user_id, issue_id, type, actor_id, created_at, read_at)
      select ${workspaceId}::uuid, ${member}::uuid, i.id, 'commented', ${owner}::uuid,
        i.created_at + g * interval '1 second', case when (i.number + g) % 5 > 0 then i.created_at end
      from issue i cross join generate_series(1, 2) as g
      where i.project_id = any(${sql.param(projects)}::uuid[]) and i.number <= 5000`);
    // 20,000 stored results of one client, and 10 of another.
    const [low, high] = [owner, member].sort() as [string, string];
    await db.execute(sql`
      insert into client_mutation_result (client_id, mutation_id, user_id, name, outcome, result)
      select c.client_id, gen_random_uuid(), c.user_id, 'issue.set_title', 'applied', '{}'
      from (values (${clients.low}::uuid, ${low}::uuid, 20000), (${clients.high}::uuid, ${high}::uuid, 10))
        as c(client_id, user_id, results), generate_series(1, c.results)`);
    await db.execute(sql`vacuum analyze`);
  });

  afterAll(() => database?.onApplicationShutdown());

  /** Runs `work` and gives the plan of each statement it sent that `picks`: its nodes, the root first. */
  async function plansOf(work: () => Promise<unknown>, picks: (text: string) => boolean): Promise<PlanNode[][]> {
    const spy = vi.spyOn(pg.Client.prototype, 'query');
    let calls: unknown[][];
    try {
      await work();
      calls = [...(spy.mock.calls as unknown[][])];
    } finally {
      spy.mockRestore();
    }
    const found = calls
      .map(([config, values]) => ({ ...(config as { text?: string; values?: unknown[] }), bound: values }))
      .filter((call) => call.text !== undefined && picks(call.text));
    if (found.length === 0) throw new Error('The statement was not sent');
    const plans: PlanNode[][] = [];
    for (const call of found) {
      const { rows } = await explainPool.query<{ 'QUERY PLAN': [{ Plan: PlanNode }] }>(
        `explain (analyze, buffers, format json) ${call.text}`,
        (call.bound as unknown[] | undefined) ?? call.values,
      );
      plans.push(nodes(rows[0]?.['QUERY PLAN'][0].Plan as PlanNode));
    }
    return plans;
  }

  const planOf = async (work: () => Promise<unknown>, picks: (text: string) => boolean) =>
    (await plansOf(work, picks))[0] as PlanNode[];

  const indexes = (plan: PlanNode[]) => plan.flatMap((node) => node['Index Name'] ?? []);
  /** The node types from the root down to the scan of `index`: what stands between the limit and the index. */
  const above = (node: PlanNode, index: string): string[] | undefined => {
    if (node['Index Name'] === index) return [];
    for (const child of node.Plans ?? []) {
      const rest = above(child, index);
      if (rest) return [node['Node Type'], ...rest];
    }
    return undefined;
  };
  /** `index` gives the page its order: nothing sorts its rows again. */
  const expectOrderedBy = (plan: PlanNode[], index: string) => {
    const path = above(plan[0] as PlanNode, index);
    expect(path, indexes(plan).join()).toBeDefined();
    expect(path?.filter((type) => type.includes('Sort'))).toEqual([]);
  };
  const buffers = (plan: PlanNode[]) => (plan[0]?.['Shared Hit Blocks'] ?? 0) + (plan[0]?.['Shared Read Blocks'] ?? 0);

  /** The buffers of all the statements of a page together. */
  const total = (plans: PlanNode[][]) => plans.reduce((sum, plan) => sum + buffers(plan), 0);

  const listQuery = (text: string) => text.includes('from "issue" inner join "project"') && text.includes('limit');
  const inboxQuery = (text: string) => text.includes('from "notification" inner join "issue"');

  /** The cursor after `pages` pages. */
  async function cursorAfter(pages: number, page: (cursor: string | undefined) => Promise<{ next_cursor: unknown }>) {
    let cursor: string | undefined;
    for (let index = 0; index < pages; index++) cursor = (await page(cursor)).next_cursor as string;
    return cursor as string;
  }

  const SORTS = {
    updated_at: 'issue_updated_at_id_idx',
    created_at: 'issue_created_at_id_idx',
    priority: 'issue_priority_rank_id_idx',
    due_date: 'issue_due_date_id_idx',
  } as const;

  /** The descending order of the due date has its own key, so that an issue without one comes last there too. */
  const indexOf = (sort: keyof typeof SORTS, order: 'asc' | 'desc') =>
    sort === 'due_date' && order === 'desc' ? 'issue_due_date_desc_id_idx' : SORTS[sort];

  for (const sort of Object.keys(SORTS) as (keyof typeof SORTS)[]) {
    it(`reads a page of the issue list by ${sort} through its index, from the cursor on`, async () => {
      for (const order of ['asc', 'desc'] as const) {
        const index = indexOf(sort, order);
        const query: IssueListQuery = { sort, order, limit: '50' };
        const { next_cursor } = await issues.list(member, workspaceId, query);
        const first = await planOf(() => issues.list(member, workspaceId, query), listQuery);
        expectOrderedBy(first, index);
        expect(buffers(first)).toBeLessThan(300);
        // After a cursor, the statement for the issues with its key may sort the few it finds: the reads count.
        const next = { ...query, cursor: next_cursor as string };
        expect(total(await plansOf(() => issues.list(member, workspaceId, next), listQuery))).toBeLessThan(300);
      }
    });
  }

  // Postgres estimates `(sort key, id) > (cursor)` from the sort key alone. Deep in a group of equal keys it then
  // expects no rows, and picked a plan that read every issue of the person (32,000 buffers here).
  it.each([
    ['due_date', 'asc'],
    ['due_date', 'desc'],
    ['priority', 'asc'],
  ] as const)('reads only its page deep among equal sort keys (%s %s)', async (sort, order) => {
    const query: IssueListQuery = { sort, order, limit: '100' };
    const cursor = await cursorAfter(45, (from) =>
      issues.list(member, workspaceId, { ...query, ...(from ? { cursor: from } : {}) }),
    );
    const plans = await plansOf(() => issues.list(member, workspaceId, { ...query, cursor }), listQuery);
    expect(total(plans)).toBeLessThan(300);
  });

  // The page-order index holds every issue: walking it for a person who sees 10 of the oldest reads them all.
  it('does not walk the page order of everyone’s issues for a person who sees a few', async () => {
    const page = await issues.list(loner, workspaceId, {});
    expect(page.items).toHaveLength(10);
    const plan = await planOf(() => issues.list(loner, workspaceId, {}), listQuery);
    expect(indexes(plan)).not.toContain('issue_updated_at_id_idx');
    expect(buffers(plan)).toBeLessThan(100);
  });

  it('reads an Inbox page through its index, from the cursor on', async () => {
    const first = await inbox.list(member, workspaceId, {});
    const plan = await planOf(() => inbox.list(member, workspaceId, {}), inboxQuery);
    const second = await planOf(
      () => inbox.list(member, workspaceId, { cursor: first.next_cursor as string }),
      inboxQuery,
    );
    for (const nodesOfPage of [plan, second]) {
      expectOrderedBy(nodesOfPage, 'notification_inbox_idx');
      expect(buffers(nodesOfPage)).toBeLessThan(500);
    }
    const scan = second.find((node) => node['Index Name'] === 'notification_inbox_idx');
    expect(scan?.['Index Cond']).toContain('ROW(');
  });

  // The same estimate, for the Inbox: a cursor on a read row read every notification after it (30,000 buffers here).
  it('reads only its Inbox page deep among the read rows', async () => {
    // Four in five of the 10,000 are read: page 100 and page 180 are far down among them.
    for (const pages of [100, 180]) {
      const cursor = await cursorAfter(pages, (from) => inbox.list(member, workspaceId, from ? { cursor: from } : {}));
      const plans = await plansOf(() => inbox.list(member, workspaceId, { cursor }), inboxQuery);
      for (const plan of plans) expectOrderedBy(plan, 'notification_inbox_idx');
      expect(total(plans), `page ${pages}`).toBeLessThan(500);
    }
  });

  const body = (clientId: string) =>
    ({
      protocol_version: SYNC_PROTOCOL_VERSION,
      workspace_id: workspaceId,
      client_id: clientId,
      mutations: [],
    }) as unknown as PushRequest;

  it('checks who owns a client’s results without reading them all', async () => {
    const [low] = [owner, member].sort() as [string, string];
    const plan = await planOf(
      () => push.push(low, body(clients.low)),
      (text) => text.includes('from "client_mutation_result"'),
    );
    expect(indexes(plan)).toContain('client_mutation_result_client_id_user_id_idx');
    expect(buffers(plan)).toBeLessThan(10);
  });

  it('refuses a client with another person’s results, whether their user ID is below or above', async () => {
    const [low, high] = [owner, member].sort() as [string, string];
    await expect(push.push(high, body(clients.low))).rejects.toThrow('This client belongs to another person');
    await expect(push.push(low, body(clients.high))).rejects.toThrow('This client belongs to another person');
    await expect(push.push(low, body(clients.low))).resolves.toEqual([]);
    await expect(push.push(high, body(clients.high))).resolves.toEqual([]);
  });

  /** Every page of a list, joined. */
  async function walk(
    page: (cursor: string | undefined) => Promise<{ items: { id: string }[]; next_cursor: unknown }>,
  ) {
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const next = await page(cursor);
      ids.push(...next.items.map((item) => item.id));
      cursor = (next.next_cursor as string | null) ?? undefined;
    } while (cursor !== undefined);
    return ids;
  }

  const compare = <T>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);

  it('pages issues with equal sort keys by ID, in both directions', async () => {
    const db = testDatabase.db;
    const team = await createTeam(db, { workspaceId });
    const person = (await createTeamMember(db, { teamId: team.id })).userId;
    const projectId = team.defaultProjectId;
    const times = [new Date('2040-01-01'), new Date('2040-01-02')];
    const made: Issue[] = [];
    for (let index = 0; index < 8; index++) {
      made.push(
        await createIssue(db, {
          projectId,
          creatorId: owner,
          priority: index % 2 ? 'high' : 'none',
          dueDate: index % 3 ? '2040-02-01' : null,
          createdAt: times[index % 2],
          updatedAt: times[(index >> 1) % 2],
        }),
      );
    }
    const keys = {
      updated_at: (row: Issue) => row.updatedAt.toISOString(),
      created_at: (row: Issue) => row.createdAt.toISOString(),
      priority: (row: Issue) => String(issuePrioritySchema.options.indexOf(row.priority)),
      due_date: (row: Issue) => row.dueDate ?? '9999-99-99',
    };
    // Without a due date an issue is last in the descending order as well.
    const descending = { ...keys, due_date: (row: Issue) => row.dueDate ?? '' };
    for (const [sort, key] of Object.entries(keys) as [keyof typeof keys, (typeof keys)['updated_at']][]) {
      for (const order of ['asc', 'desc'] as const) {
        const sign = order === 'asc' ? 1 : -1;
        const by = order === 'desc' ? descending[sort] : key;
        const expected = [...made].sort((a, b) => sign * (compare(by(a), by(b)) || compare(a.id, b.id)));
        const seen = await walk((cursor) =>
          issues.list(person, workspaceId, { sort, order, limit: '3', ...(cursor ? { cursor } : {}) }),
        );
        expect(seen, `${sort} ${order}`).toEqual(expected.map((row) => row.id));
      }
    }
  });

  it('pages the Inbox unread first, each group newest first, then by ID, at every page size', async () => {
    const db = testDatabase.db;
    const team = await createTeam(db, { workspaceId });
    const person = (await createTeamMember(db, { teamId: team.id })).userId;
    const { id: issueId } = await createIssue(db, { projectId: team.defaultProjectId, creatorId: owner });
    const made: Notification[] = [];
    for (let index = 0; index < 9; index++) {
      made.push(
        await createNotification(db, {
          userId: person,
          issueId,
          actorId: owner,
          // Three times, each shared by read and unread rows.
          createdAt: new Date(Date.UTC(2040, 0, 1 + (index % 3))),
          readAt: index % 2 ? new Date(Date.UTC(2040, 1, 1)) : null,
        }),
      );
    }
    const expected = [...made]
      .sort(
        (a, b) =>
          Number(a.readAt !== null) - Number(b.readAt !== null) ||
          b.createdAt.getTime() - a.createdAt.getTime() ||
          compare(b.id, a.id),
      )
      .map((row) => row.id);
    for (const limit of ['1', '2', '4']) {
      const seen = await walk((cursor) => inbox.list(person, workspaceId, { limit, ...(cursor ? { cursor } : {}) }));
      expect(seen, `limit ${limit}`).toEqual(expected);
    }
  });
});
