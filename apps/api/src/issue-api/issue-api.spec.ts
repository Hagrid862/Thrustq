import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { INestApplication } from '@nestjs/common';
import {
  type ApiTokenScope,
  activityPageSchema,
  addDays,
  apiErrorSchema,
  commentPageSchema,
  commentSchema,
  cycleListSchema,
  type Issue,
  type IssueRelationEntry,
  issueDetailSchema,
  issuePageSchema,
  issueSchema,
  labelListSchema,
  labelRefSchema,
  memberListSchema,
  projectListSchema,
  searchResultSchema,
  statusListSchema,
  teamListSchema,
  teamStatusRefSchema,
  utcDate,
} from '@thrustq/shared';
import { and, asc, count, eq, gt, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { ApiTokenService } from '../auth/api-token.service.js';
import {
  activityEvent,
  assignmentMarker,
  change,
  clientMutationResult,
  cycle,
  issue,
  label,
  notification,
  project,
  rateLimitCounter,
  team,
  teamStatus,
} from '../database/schema.js';
import { as, startApp, uuid7 } from '../leak-suite/world.js';
import { mutationHandlers } from '../sync/handlers/index.js';
import { PushService } from '../sync/push.service.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createComment,
  createCycle,
  createIssue,
  createLabel,
  createProject,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { carryCounts } from '../test/rate-limit.js';
import { apiClientId, RequestIds } from './idempotency.js';
import { IssueReader } from './issue-reader.service.js';
import { API_WRITE_LIMIT } from './issue-writer.service.js';

/** The client id API writes were stored under before migration 0032: a UUID v7 shaped hash of the person's id. */
function formerClientId(userId: string): string {
  const b = createHash('sha256').update(`thrustq-api-client\u0000${userId}`, 'utf8').digest().subarray(0, 16);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// The issue endpoints (#405): the contract of every route, the idempotency of writes, the parity with the web app's
// writes, and the limits. Who may see what is in `leak-suite/issue-api-paths.spec.ts`.

describe.runIf(hasTestDatabase)('issue endpoints', () => {
  // Some tests make fifty requests, and the whole suite runs beside the others on a loaded machine.
  vi.setConfig({ testTimeout: 30_000 });
  const database = setupTestDatabase();
  let app: INestApplication;
  let workspaceId: string;
  let teamId: string;
  let triageId: string;
  let projectId: string;
  let labelId: string;
  let otherLabelId: string;
  let owner: string;
  let member: string;
  let other: string;
  /** A team the members are not in, and the cycles of the two teams: the one running today, one past, one next. */
  let hiddenTeamId: string;
  const cycles = {} as Record<'past' | 'current' | 'next' | 'hidden', string>;
  const today = utcDate(new Date());
  const tokens = {} as Record<string, string>;

  beforeAll(async () => {
    app = await startApp(database.url);
    const db = database.db;
    const workspace = await createWorkspace(db, { name: 'Contract workspace' });
    workspaceId = workspace.id;
    owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    const team = await createTeam(db, { workspaceId, name: 'Contract team' });
    teamId = team.id;
    triageId = team.defaultProjectId;
    projectId = (await createProject(db, { teamId, prefix: 'API', name: 'Contract project' })).id;
    member = (await createTeamMember(db, { teamId })).userId;
    other = (await createTeamMember(db, { teamId })).userId;
    hiddenTeamId = (await createTeam(db, { workspaceId, name: 'Hidden team' })).id;
    const dates = (from: number, to: number) => ({ startsOn: addDays(today, from), endsOn: addDays(today, to) });
    cycles.past = (await createCycle(db, { teamId, ...dates(-16, -3) })).id;
    cycles.current = (await createCycle(db, { teamId, name: 'Launch', ...dates(-2, 11) })).id;
    cycles.next = (await createCycle(db, { teamId, ...dates(12, 25) })).id;
    cycles.hidden = (await createCycle(db, { teamId: hiddenTeamId, ...dates(-2, 11) })).id;
    labelId = (await createLabel(db, { workspaceId, name: 'Bug', color: 'red' })).id;
    otherLabelId = (await createLabel(db, { workspaceId, name: 'Docs', color: 'blue' })).id;
    const service = app.get(ApiTokenService);
    for (const [name, userId] of [
      ['owner', owner],
      ['member', member],
      ['other', other],
    ] as const) {
      for (const scope of ['read', 'read_write'] as const) {
        tokens[`${name}:${scope}`] = (
          await service.create(userId, { name: `${name} ${scope}`, scope, expiresInDays: 30 })
        ).secret;
      }
    }
    await db.delete(rateLimitCounter);
  });
  afterAll(() => app?.close());
  // Every test starts with its tokens' write limit unused: one file makes far more than 60 writes with one token.
  beforeEach(async () => {
    await database.db.delete(rateLimitCounter);
  });

  const http = () => request(app.getHttpServer());
  const bearer = (who: string, scope: ApiTokenScope = 'read_write') => ({
    Authorization: `Bearer ${tokens[`${who}:${scope}`]}`,
  });
  const base = () => `/api/workspaces/${workspaceId}`;
  const post = (path: string, body: object, who = 'member', headers: Record<string, string> = {}) =>
    http().post(path).set(bearer(who)).set(headers).send(body);
  const patch = (path: string, body: object, who = 'member', headers: Record<string, string> = {}) =>
    http().patch(path).set(bearer(who)).set(headers).send(body);
  const get = (path: string, who = 'member') => http().get(path).set(bearer(who, 'read'));
  const maxSeq = async () => {
    const rows = await database.db.select({ seq: change.seq }).from(change).where(eq(change.workspaceId, workspaceId));
    return rows.reduce((max, row) => Math.max(max, row.seq), 0);
  };
  const create = async (body: object, who = 'member') => {
    const response = await post(`${base()}/issues`, { project_id: projectId, ...body }, who);
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return issueSchema.parse(response.body);
  };

  describe('POST /api/workspaces/{workspaceId}/issues', () => {
    it('creates an issue in a project and answers it with its key, as the person the token acts as', async () => {
      const issue = await create({
        title: '  First issue  ',
        description: 'Words',
        priority: 'high',
        status: 'todo',
        due_date: '2031-02-03',
        label_ids: [labelId],
        assignee_id: other,
      });
      expect(issue).toMatchObject({
        key: 'API-1',
        title: 'First issue',
        description: 'Words',
        description_version: 0,
        priority: 'high',
        status: 'todo',
        due_date: '2031-02-03',
        project: { prefix: 'API' },
        creator: { id: member },
        assignee: { id: other },
        parent: null,
        sub_issues: [],
      });
      expect(issue.labels.map((entry) => entry.name)).toEqual(['Bug']);
    });

    it('puts the issue in a cycle of the team with cycle_id, and answers the cycle with it', async () => {
      const issue = await create({ title: 'Sprint work', cycle_id: cycles.current });
      expect(issue.cycle).toEqual({
        id: cycles.current,
        number: 2,
        name: 'Launch',
        starts_on: addDays(today, -2),
        ends_on: addDays(today, 11),
        current: true,
      });
      const unplanned = await create({ title: 'Loose work', cycle_id: null });
      expect(unplanned.cycle).toBeNull();
      const next = await create({ title: 'Later', cycle_id: cycles.next });
      expect(next.cycle).toMatchObject({ id: cycles.next, name: null, current: false });
      expect((await get(`/api/issues/${issue.key}`)).body.cycle.id).toBe(cycles.current);
    });

    it('refuses a cycle of another team: 409 invalid_cycle for a person who sees both, 404 for one who sees the cycle’s team not', async () => {
      const both = await post(
        `${base()}/issues`,
        { title: 'Wrong team', project_id: projectId, cycle_id: cycles.hidden },
        'owner',
      );
      expect(both.status, JSON.stringify(both.body)).toBe(409);
      expect(apiErrorSchema.parse(both.body).message).toMatch(/cycle/i);
      const hidden = await post(`${base()}/issues`, {
        title: 'Hidden team',
        project_id: projectId,
        cycle_id: cycles.hidden,
      });
      expect(hidden.status).toBe(404);
      const missing = await post(`${base()}/issues`, { title: 'No such', project_id: projectId, cycle_id: uuid7() });
      expect(missing.status).toBe(404);
      expect({ ...hidden.body, requestId: null }).toEqual({ ...missing.body, requestId: null });
      expect((await post(`${base()}/issues`, { title: 'x', project_id: projectId, cycle_id: 'nope' })).status).toBe(
        400,
      );
    });

    it('makes the issue in the Triage project of a team, and a sub-issue in its parent’s project', async () => {
      const triaged = await post(`${base()}/issues`, { title: 'In triage', team_id: teamId });
      expect(triaged.status).toBe(201);
      expect(triaged.body.project.id).toBe(triageId);
      const parent = await create({ title: 'Parent' });
      const sub = await post(`${base()}/issues`, { title: 'Child', parent_id: parent.id });
      expect(sub.status, JSON.stringify(sub.body)).toBe(201);
      expect(sub.body.project.id).toBe(projectId);
      expect(sub.body.parent).toEqual({ id: parent.id, key: parent.key });
      const reread = await get(`/api/issues/${parent.key}`);
      expect(issueDetailSchema.parse(reread.body).sub_issues.map((entry) => entry.title)).toEqual(['Child']);
    });

    it('is 400 for a body that is not valid, with the issues, and for one with no project, team or parent', async () => {
      for (const body of [
        {},
        { title: '' },
        { title: 'x', project_id: projectId, team_id: teamId },
        { title: 'x' },
        { title: 'x', project_id: projectId, extra: 1 },
        { title: 'x', project_id: 'nope' },
      ]) {
        const response = await post(`${base()}/issues`, body);
        expect(response.status, JSON.stringify(body)).toBe(400);
        expect(apiErrorSchema.parse(response.body).code).toBe('validation_failed');
      }
    });

    it('is 409 for an assignee who can not see the project, and 401 without a token', async () => {
      const outsider = (await createUser(database.db)).id;
      const refused = await post(`${base()}/issues`, { title: 'x', project_id: projectId, assignee_id: outsider });
      expect(refused.status).toBe(409);
      expect((await http().post(`${base()}/issues`).send({ title: 'x', project_id: projectId })).status).toBe(401);
    });

    it('takes a description of 100,000 characters, escaped, which the default body limit would refuse', async () => {
      const description = 'é\n"'.repeat(33_333);
      const response = await post(`${base()}/issues`, { title: 'Long', project_id: projectId, description });
      expect(response.status, JSON.stringify(response.body).slice(0, 200)).toBe(201);
      expect(response.body.description).toBe(description);
      // Over the cap of the route: refused as a bad request, and only these routes take so much.
      const huge = await post(`${base()}/issues`, {
        title: 'Huge',
        project_id: projectId,
        description: 'x'.repeat(1_100_000),
      });
      expect(huge.status).toBe(400);
      const elsewhere = await http()
        .post('/api/tokens')
        .set('x-test-user-id', owner)
        .send({ name: 'x'.repeat(200_000), scope: 'read', expiresInDays: 1 });
      expect(elsewhere.status).toBe(400);
      expect(elsewhere.body.message).toBe('The request body is too large');
    });
  });

  describe('GET /api/workspaces/{workspaceId}/issues', () => {
    it('lists, filters, sorts and pages with a cursor that never repeats or skips an issue', async () => {
      const made = [];
      for (const [index, priority] of (['low', 'urgent', 'medium', 'none', 'high'] as const).entries()) {
        made.push(
          await create({
            title: `Paged ${index}`,
            priority,
            status: index % 2 ? 'done' : 'todo',
            due_date: index === 0 ? null : `2030-01-0${index}`,
            assignee_id: index === 1 ? owner : null,
          }),
        );
      }
      // Running SLAs on 3 (later) and 1 (sooner), a finished one on 2, none on the others. The trigger leaves these
      // columns alone when nothing else of the issue changes.
      const hour = (count: number) => new Date(Date.parse('2030-06-01T00:00:00.000Z') + count * 3_600_000);
      for (const [index, breaches, completed] of [
        [1, 24, null],
        [2, 1, 2],
        [3, 48, null],
      ] as const) {
        await database.db
          .update(issue)
          .set({
            slaStartedAt: hour(0),
            slaBreachesAt: hour(breaches),
            slaCompletedAt: completed === null ? null : hour(completed),
          })
          .where(eq(issue.id, made[index]?.id as string));
      }
      const all = await get(`${base()}/issues?limit=100&q=paged&sort=created_at&order=asc`);
      expect(issuePageSchema.parse(all.body).items.map((entry) => entry.title)).toEqual(
        made.map((entry) => entry.title),
      );

      for (const sort of ['updated_at', 'created_at', 'priority', 'due_date', 'sla'] as const) {
        for (const order of ['asc', 'desc'] as const) {
          const seen: string[] = [];
          let cursor: string | null = null;
          do {
            const page = await get(
              `${base()}/issues?q=paged&sort=${sort}&order=${order}&limit=2${cursor ? `&cursor=${cursor}` : ''}`,
            );
            expect(page.status, `${sort} ${order}`).toBe(200);
            const parsed = issuePageSchema.parse(page.body);
            seen.push(...parsed.items.map((entry) => entry.title));
            cursor = parsed.next_cursor;
          } while (cursor);
          const whole = await get(`${base()}/issues?q=paged&sort=${sort}&order=${order}&limit=100`);
          expect(seen, `${sort} ${order}`).toEqual(whole.body.items.map((entry: { title: string }) => entry.title));
          expect(new Set(seen).size).toBe(5);
        }
      }
      const byPriority = await get(`${base()}/issues?q=paged&sort=priority&limit=100`);
      expect(byPriority.body.items.map((entry: { priority: string }) => entry.priority)).toEqual([
        'urgent',
        'high',
        'medium',
        'low',
        'none',
      ]);
      const byDue = await get(`${base()}/issues?q=paged&sort=due_date&limit=100`);
      expect(byDue.body.items.at(-1).due_date).toBeNull();
      // Only a running SLA has a place in the order: a finished one sorts with the issues that have none, in both.
      const titles = async (order: string) =>
        (await get(`${base()}/issues?q=paged&sort=sla&order=${order}&limit=100`)).body.items.map(
          (entry: { title: string }) => entry.title,
        );
      expect((await titles('asc')).slice(0, 2)).toEqual(['Paged 1', 'Paged 3']);
      expect((await titles('desc')).slice(0, 2)).toEqual(['Paged 3', 'Paged 1']);

      const done = await get(`${base()}/issues?q=paged&status=done&limit=100`);
      expect(done.body.items.map((entry: { status: string }) => entry.status)).toEqual(['done', 'done']);
      const mine = await get(`${base()}/issues?q=paged&assignee_id=me`, 'owner');
      expect(mine.body.items.map((entry: { title: string }) => entry.title)).toEqual(['Paged 1']);
      const unassigned = await get(`${base()}/issues?q=paged&assignee_id=none&limit=100`);
      expect(unassigned.body.items).toHaveLength(4);
      const urgentOrHigh = await get(`${base()}/issues?q=paged&priority=urgent,high&limit=100`);
      expect(urgentOrHigh.body.items).toHaveLength(2);
      const inTeam = await get(`${base()}/issues?q=paged&team_id=${teamId}&project_id=${projectId}&limit=100`);
      expect(inTeam.body.items).toHaveLength(5);
      expect((await get(`${base()}/issues?q=paged&team_id=${triageId}`)).body.items).toEqual([]);
    });

    it('filters by label and by parent, and finds text in the title or the description, folded', async () => {
      const labelled = await create({ title: 'Łódź plan', description: 'Cafe menu', label_ids: [otherLabelId] });
      const byLabel = await get(`${base()}/issues?label_id=${otherLabelId}`);
      expect(byLabel.body.items.map((entry: { id: string }) => entry.id)).toEqual([labelled.id]);
      expect((await get(`${base()}/issues?q=lodz`)).body.items.map((entry: { id: string }) => entry.id)).toEqual([
        labelled.id,
      ]);
      expect((await get(`${base()}/issues?q=cafe`)).body.items.map((entry: { id: string }) => entry.id)).toEqual([
        labelled.id,
      ]);
      expect((await get(`${base()}/issues?q=${encodeURIComponent('100%_\\')}`)).body.items).toEqual([]);
      const none = await get(`${base()}/issues?parent_id=none&q=plan`);
      expect(none.body.items).toHaveLength(1);
    });

    it('filters by cycle: the running one, a cycle id, or none, with the cycle in every item', async () => {
      const inCurrent = await create({ title: 'Cyc current', cycle_id: cycles.current });
      const inNext = await create({ title: 'Cyc next', cycle_id: cycles.next });
      const inNone = await create({ title: 'Cyc none' });
      const ids = async (query: string, who = 'member') =>
        issuePageSchema
          .parse((await get(`${base()}/issues?q=cyc&${query}`, who)).body)
          .items.map((entry) => entry.id)
          .sort();
      expect(await ids('cycle=current')).toEqual([inCurrent.id]);
      expect(await ids(`cycle=${cycles.next}`)).toEqual([inNext.id]);
      expect(await ids('cycle=none')).toEqual([inNone.id]);
      expect(await ids('')).toEqual([inCurrent.id, inNext.id, inNone.id].sort());
      // Joined with the other filters by AND, like the rest.
      expect(await ids(`cycle=current&status=done`)).toEqual([]);
      expect(await ids(`cycle=current&team_id=${teamId}`)).toEqual([inCurrent.id]);
      const page = issuePageSchema.parse((await get(`${base()}/issues?q=cyc&sort=created_at&order=asc`)).body);
      expect(page.items.map((entry) => entry.cycle?.id ?? null)).toEqual([cycles.current, cycles.next, null]);
      // A cycle of a team the person doesn't see answers like a cycle that is not there: an empty page.
      const hidden = await get(`${base()}/issues?cycle=${cycles.hidden}`);
      const missing = await get(`${base()}/issues?cycle=${uuid7()}`);
      expect(hidden.status).toBe(200);
      expect(hidden.body).toEqual(missing.body);
      expect(hidden.body.items).toEqual([]);
    });

    it('is 400 for a limit over 100, an unknown sort or filter, and a cursor for another sort or one that is not ours', async () => {
      for (const query of [
        'cycle=next',
        'limit=101',
        'limit=0',
        'limit=x',
        'sort=title',
        'status=nope',
        'nope=1',
        'cursor=garbage',
        'assignee_id=nobody',
      ]) {
        const response = await get(`${base()}/issues?${query}`);
        expect(response.status, query).toBe(400);
      }
      const first = await get(`${base()}/issues?limit=1&sort=created_at`);
      expect((await get(`${base()}/issues?sort=updated_at&cursor=${first.body.next_cursor}`)).status).toBe(400);
    });

    it('answers a cookie session as it does a token', async () => {
      const response = await as(app, member).get(`${base()}/issues?limit=1`);
      expect(response.status).toBe(200);
      expect(issuePageSchema.parse(response.body).items).toHaveLength(1);
      expect((await http().get(`${base()}/issues`)).status).toBe(401);
    });
  });

  describe('GET /api/issues/{idOrKey}', () => {
    it('gives the issue by id and by key with its comments and Activity, and pages both', async () => {
      const issue = await create({ title: 'Detail issue' });
      for (const text of ['one', 'two', 'three']) {
        expect((await post(`/api/issues/${issue.key}/comments`, { body: text })).status).toBe(201);
      }
      await patch(`/api/issues/${issue.id}`, { status: 'in_progress', priority: 'urgent' });
      const byKey = issueDetailSchema.parse((await get(`/api/issues/${issue.key.toLowerCase()}`)).body);
      const byId = issueDetailSchema.parse((await get(`/api/issues/${issue.id}`)).body);
      expect(byKey).toEqual(byId);
      expect(byKey.comments.items.map((entry) => entry.body)).toEqual(['one', 'two', 'three']);
      expect(byKey.activity.items.map((entry) => entry.kind)).toEqual([
        'issue_created',
        'comment_created',
        'comment_created',
        'comment_created',
        'status_changed',
        'priority_changed',
      ]);

      const firstPage = commentPageSchema.parse((await get(`/api/issues/${issue.key}/comments?limit=2`)).body);
      expect(firstPage.items.map((entry) => entry.body)).toEqual(['one', 'two']);
      const second = commentPageSchema.parse(
        (await get(`/api/issues/${issue.key}/comments?limit=2&cursor=${firstPage.next_cursor}`)).body,
      );
      expect(second.items.map((entry) => entry.body)).toEqual(['three']);
      expect(second.next_cursor).toBeNull();
      const act = activityPageSchema.parse((await get(`/api/issues/${issue.id}/activity?limit=4`)).body);
      expect(act.items).toHaveLength(4);
      const rest = activityPageSchema.parse(
        (await get(`/api/issues/${issue.id}/activity?limit=4&cursor=${act.next_cursor}`)).body,
      );
      expect(rest.items).toHaveLength(2);
      const short = issueDetailSchema.parse(
        (await get(`/api/issues/${issue.id}?comments_limit=1&activity_limit=1`)).body,
      );
      expect(short.comments.items).toHaveLength(1);
      expect(short.comments.next_cursor).not.toBeNull();
    });

    it('is 404 for a key or id that is nothing, malformed or not the caller’s, and finds an issue by an old key after it moved', async () => {
      for (const reference of ['API-99999', 'NOPE-1', 'api', '12', MISSING_ID, 'API-0', 'API-99999999999']) {
        const response = await get(`/api/issues/${reference}`);
        expect(response.status, reference).toBe(404);
      }
      const traveller = await create({ title: 'Traveller' });
      const target = await createProject(database.db, { teamId, prefix: 'MOV', name: 'Target' });
      const moved = await as(app, owner).post('/api/sync/push', {
        protocol_version: 1,
        workspace_id: workspaceId,
        client_id: uuid7(),
        mutations: [
          { mutation_id: uuid7(), name: 'issue.move', args: { issue_id: traveller.id, project_id: target.id } },
        ],
      });
      expect(moved.body.results[0].status).toBe('applied');
      const byOld = issueDetailSchema.parse((await get(`/api/issues/${traveller.key}`)).body);
      expect(byOld.id).toBe(traveller.id);
      expect(byOld.key).toBe('MOV-1');
      const activity = await get(`/api/issues/MOV-1/activity`);
      const movedEntry = activity.body.items.find((entry: { kind: string }) => entry.kind === 'moved');
      expect(movedEntry.moved).toEqual({ from: traveller.key, to: 'MOV-1' });
    });

    it('asks for the workspace when a key is in several of the person’s workspaces', async () => {
      const second = await createWorkspace(database.db, { name: 'Second' });
      await createWorkspaceMember(database.db, { workspaceId: second.id, userId: member });
      const team = await createTeam(database.db, { workspaceId: second.id });
      await createTeamMember(database.db, { teamId: team.id, userId: member });
      const project = await createProject(database.db, { teamId: team.id, workspaceId: second.id, prefix: 'API' });
      const twin = await createIssue(database.db, {
        projectId: project.id,
        creatorId: member,
        number: 1,
        title: 'Twin',
      });
      const browser = (path: string) => http().get(path).set(TEST_USER_HEADER, member);
      const ambiguous = await browser('/api/issues/API-1');
      expect(ambiguous.status).toBe(400);
      expect((await browser(`/api/issues/API-1?workspace_id=${second.id}`)).body.id).toBe(twin.id);
      expect((await browser(`/api/issues/API-1?workspace_id=${workspaceId}`)).body.title).toBe('First issue');
    });

    it('finds a key only in the workspace of the token, however many the person is in (#716)', async () => {
      expect((await get('/api/issues/API-1')).body.title).toBe('First issue');
      expect((await get(`/api/issues/API-1?workspace_id=${workspaceId}`)).body.title).toBe('First issue');
    });
  });

  describe('PATCH /api/issues/{idOrKey}', () => {
    it('changes every field with the mutations of the registry, answering the issue, with its Activity written', async () => {
      const issue = await create({ title: 'Patch me' });
      const response = await patch(`/api/issues/${issue.key}`, {
        title: 'Patched',
        description: 'New words',
        description_version: 0,
        status: 'in_review',
        priority: 'low',
        assignee_id: other,
        due_date: '2032-05-06',
      });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      const patched = issueSchema.parse(response.body);
      expect(patched).toMatchObject({
        title: 'Patched',
        description: 'New words',
        description_version: 1,
        status: 'in_review',
        priority: 'low',
        assignee: { id: other },
        due_date: '2032-05-06',
      });
      const kinds = (
        await database.db
          .select({ kind: activityEvent.kind })
          .from(activityEvent)
          .where(eq(activityEvent.issueId, issue.id))
          .orderBy(asc(activityEvent.createdAt), asc(activityEvent.id))
      ).map((row) => row.kind);
      expect(kinds).toEqual([
        'issue_created',
        'title_changed',
        'description_changed',
        'status_changed',
        'priority_changed',
        'assignee_changed',
        'due_date_changed',
      ]);
      const cleared = await patch(`/api/issues/${issue.id}`, { assignee_id: null, due_date: null });
      expect(cleared.body.assignee).toBeNull();
      expect(cleared.body.due_date).toBeNull();
      expect(await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, issue.id))).toEqual(
        [],
      );
    });

    it('is a 409 with the current version when the description changed since, and the text is not replaced', async () => {
      const issue = await create({ title: 'Conflict', description: 'mine' });
      expect((await patch(`/api/issues/${issue.id}`, { description: 'theirs', description_version: 0 })).status).toBe(
        200,
      );
      const stale = await patch(`/api/issues/${issue.id}`, { description: 'stale', description_version: 0 });
      expect(stale.status).toBe(409);
      expect(apiErrorSchema.parse(stale.body)).toMatchObject({ code: 'conflict', current_version: 1 });
      expect((await get(`/api/issues/${issue.id}`)).body.description).toBe('theirs');
      // A description needs the version it is written against, and a body needs something to change.
      expect((await patch(`/api/issues/${issue.id}`, { description: 'x' })).status).toBe(400);
      expect((await patch(`/api/issues/${issue.id}`, { description_version: 1 })).status).toBe(400);
      expect((await patch(`/api/issues/${issue.id}`, {})).status).toBe(400);
    });

    it('stops at the first field the rules refuse and leaves the earlier ones changed', async () => {
      const issue = await create({ title: 'Partial' });
      const outsider = (await createUser(database.db)).id;
      const body = { title: 'Changed anyway', status: 'done', assignee_id: outsider, priority: 'urgent' };
      const headers = { 'Idempotency-Key': 'partial-1' };
      const response = await patch(`/api/issues/${issue.id}`, body, 'member', headers);
      expect(response.status).toBe(409);
      // The answer names what was changed and what was not, and a retry says it is the stored one.
      const report = { applied_fields: ['title', 'status', 'priority'], failed_field: 'assignee_id' };
      expect(apiErrorSchema.parse(response.body)).toMatchObject(report);
      expect(response.headers['idempotent-replayed']).toBeUndefined();
      const again = await patch(`/api/issues/${issue.id}`, body, 'member', headers);
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject(report);
      expect(again.headers['idempotent-replayed']).toBe('true');
      const after = (await get(`/api/issues/${issue.id}`)).body;
      // In the order of the docs: title, description, status, priority, then the assignee, which stopped it.
      expect(after).toMatchObject({ title: 'Changed anyway', status: 'done', priority: 'urgent', assignee: null });
    });

    it('sets and clears the parent of an issue, never across projects', async () => {
      const parent = await create({ title: 'P' });
      const child = await create({ title: 'C' });
      expect((await patch(`/api/issues/${child.id}`, { parent_id: parent.id })).body.parent.key).toBe(parent.key);
      expect((await patch(`/api/issues/${child.id}`, { parent_id: null })).body.parent).toBeNull();
      const foreign = await createIssue(database.db, { projectId: triageId, creatorId: member });
      const across = await patch(`/api/issues/${child.id}`, { parent_id: foreign.id });
      expect(across.status).toBe(409);
    });
  });

  describe('POST /api/issues/{idOrKey}/labels', () => {
    it('adds a label, again without harm, and removes it with DELETE /api/issues/{idOrKey}/labels/{labelId}', async () => {
      const issue = await create({ title: 'Labelled' });
      const added = await post(`/api/issues/${issue.key}/labels`, { label_id: labelId });
      expect(added.status).toBe(200);
      expect(issueSchema.parse(added.body).labels.map((entry) => entry.id)).toEqual([labelId]);
      expect((await post(`/api/issues/${issue.key}/labels`, { label_id: labelId })).body.labels).toHaveLength(1);
      const removed = await http().delete(`/api/issues/${issue.key}/labels/${labelId}`).set(bearer('member'));
      expect(removed.status).toBe(200);
      expect(removed.body.labels).toEqual([]);
      expect((await http().delete(`/api/issues/${issue.key}/labels/${labelId}`).set(bearer('member'))).status).toBe(
        200,
      );
      expect((await post(`/api/issues/${issue.key}/labels`, { label_id: MISSING_ID })).status).toBe(404);
    });
  });

  describe('POST /api/issues/{idOrKey}/relations', () => {
    const relationsOf = async (issueId: string, who = 'member') => {
      const response = await get(`/api/issues/${issueId}`, who);
      expect(response.status).toBe(200);
      return issueDetailSchema.parse(response.body).relations;
    };
    const entry = (relations: readonly IssueRelationEntry[], type: string, key: string) =>
      relations.find((relation) => relation.type === type && relation.issue.key === key);

    it('adds a relation from the side of the issue in the path, which the other issue reads turned around', async () => {
      const a = await create({ title: 'Relation A' });
      const b = await create({ title: 'Relation B' });
      const c = await create({ title: 'Relation C', project_id: triageId });
      const added = await post(`/api/issues/${a.key}/relations`, { type: 'blocks', related_issue: b.key });
      expect(added.status, JSON.stringify(added.body)).toBe(200);
      const answered = issueSchema.parse(added.body);
      expect(answered.relations).toEqual([
        {
          id: expect.any(String),
          type: 'blocks',
          issue: { id: b.id, key: b.key, title: 'Relation B', status: b.status },
        },
      ]);
      expect(entry(await relationsOf(b.key), 'blocked_by', a.key)).toBeDefined();
      // The other sides, by id and by key, across projects of the team.
      expect((await post(`/api/issues/${a.id}/relations`, { type: 'blocked_by', related_issue: c.id })).status).toBe(
        200,
      );
      expect(
        (await post(`/api/issues/${a.id}/relations`, { type: 'duplicated_by', related_issue: c.key })).status,
      ).toBe(200);
      expect((await post(`/api/issues/${b.id}/relations`, { type: 'related', related_issue: c.key })).status).toBe(200);
      const ofA = await relationsOf(a.key);
      expect(entry(ofA, 'blocked_by', c.key)).toBeDefined();
      expect(entry(ofA, 'duplicated_by', c.key)).toBeDefined();
      const ofC = await relationsOf(c.key);
      expect(entry(ofC, 'blocks', a.key)).toBeDefined();
      expect(entry(ofC, 'duplicate_of', a.key)).toBeDefined();
      expect(entry(ofC, 'related', b.key)).toBeDefined();
      // A related pair reads the same from both ends, whichever end sent it.
      expect(entry(await relationsOf(b.key), 'related', c.key)).toBeDefined();
      const flipped = await post(`/api/issues/${c.key}/relations`, { type: 'related', related_issue: b.key });
      expect(flipped.status).toBe(200);
      expect((await relationsOf(c.key)).filter((relation) => relation.type === 'related')).toHaveLength(1);
    });

    it('does nothing the second time, writes an Activity entry on each issue the first time, and answers the same', async () => {
      const a = await create({ title: 'Once A' });
      const b = await create({ title: 'Once B' });
      const before = await maxSeq();
      const first = await post(`/api/issues/${a.key}/relations`, { type: 'duplicate_of', related_issue: b.key });
      const afterFirst = await maxSeq();
      expect(afterFirst).toBeGreaterThan(before);
      const again = await post(`/api/issues/${a.key}/relations`, { type: 'duplicate_of', related_issue: b.key });
      expect(again.status).toBe(200);
      expect(again.body.relations).toEqual(first.body.relations);
      expect(await maxSeq()).toBe(afterFirst);
      for (const [id, type] of [
        [a.id, 'duplicate_of'],
        [b.id, 'duplicated_by'],
      ] as const) {
        const page = activityPageSchema.parse((await get(`/api/issues/${id}/activity`)).body);
        expect(page.items.filter((item) => item.kind === 'relation_added').map((item) => item.data)).toEqual([
          { type },
        ]);
      }
    });

    it('is 400 for a relation to itself, a type that does not exist or a body with more in it, and 404 for an issue that is not there', async () => {
      const a = await create({ title: 'Bad A' });
      expect((await post(`/api/issues/${a.key}/relations`, { type: 'blocks', related_issue: a.key })).status).toBe(400);
      expect((await post(`/api/issues/${a.key}/relations`, { type: 'blocks', related_issue: a.id })).status).toBe(400);
      expect(
        (await post(`/api/issues/${a.key}/relations`, { type: 'depends_on', related_issue: 'API-1' })).status,
      ).toBe(400);
      expect(
        (await post(`/api/issues/${a.key}/relations`, { type: 'blocks', related_issue: 'API-1', extra: 1 })).status,
      ).toBe(400);
      expect((await post(`/api/issues/${a.key}/relations`, { type: 'blocks' })).status).toBe(400);
      expect((await post(`/api/issues/${a.key}/relations`, { type: 'blocks', related_issue: MISSING_ID })).status).toBe(
        404,
      );
      expect((await post(`/api/issues/${MISSING_ID}/relations`, { type: 'blocks', related_issue: a.key })).status).toBe(
        404,
      );
      expect(await relationsOf(a.key)).toEqual([]);
    });

    it('is 409 when the project of either issue is archived, and writes nothing', async () => {
      const closing = await createProject(database.db, { teamId, prefix: 'ARC', name: 'Closing project' });
      const a = await create({ title: 'Open side' });
      const b = await create({ title: 'Closing side', project_id: closing.id });
      await database.db.update(project).set({ archivedAt: new Date() }).where(eq(project.id, closing.id));
      const before = await maxSeq();
      for (const [from, to] of [
        [a.key, b.key],
        [b.key, a.key],
      ]) {
        const response = await post(`/api/issues/${from}/relations`, { type: 'related', related_issue: to });
        expect(response.status, `${from} to ${to}`).toBe(409);
      }
      expect(await maxSeq()).toBe(before);
      // The other tests list the projects of the team: this one is open again for them.
      await database.db.update(project).set({ archivedAt: null }).where(eq(project.id, closing.id));
    });

    it('takes an Idempotency-Key: the same key again gets the first answer and changes nothing', async () => {
      const a = await create({ title: 'Key A' });
      const b = await create({ title: 'Key B' });
      const headers = { 'Idempotency-Key': 'relation-key-1' };
      const first = await post(
        `/api/issues/${a.key}/relations`,
        { type: 'blocks', related_issue: b.key },
        'member',
        headers,
      );
      expect(first.headers['idempotent-replayed']).toBeUndefined();
      const after = await maxSeq();
      const second = await post(
        `/api/issues/${a.key}/relations`,
        { type: 'blocks', related_issue: b.key },
        'member',
        headers,
      );
      expect(second.status).toBe(200);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(second.body.relations).toEqual(first.body.relations);
      expect(await maxSeq()).toBe(after);
    });
  });

  describe('DELETE /api/issues/{idOrKey}/relations/{relationId}', () => {
    const del = (path: string, who = 'member', headers: Record<string, string> = {}) =>
      http().delete(path).set(bearer(who)).set(headers);

    it('removes the relation from either of its issues, writes an Activity entry on each, and answers the issue', async () => {
      const a = await create({ title: 'Remove A' });
      const b = await create({ title: 'Remove B' });
      const added = issueSchema.parse(
        (await post(`/api/issues/${a.key}/relations`, { type: 'blocks', related_issue: b.key })).body,
      );
      const relation = added.relations[0] as IssueRelationEntry;
      // From the other side: the same id.
      const removed = await del(`/api/issues/${b.key}/relations/${relation.id}`);
      expect(removed.status, JSON.stringify(removed.body)).toBe(200);
      expect(issueSchema.parse(removed.body).relations).toEqual([]);
      expect(issueDetailSchema.parse((await get(`/api/issues/${a.key}`)).body).relations).toEqual([]);
      for (const id of [a.id, b.id]) {
        const page = activityPageSchema.parse((await get(`/api/issues/${id}/activity`)).body);
        expect(page.items.map((item) => item.kind).filter((kind) => kind.startsWith('relation_'))).toEqual([
          'relation_added',
          'relation_removed',
        ]);
      }
    });

    it('is 404 for a relation that is not on this issue, and for one that is gone', async () => {
      const a = await create({ title: 'Gone A' });
      const b = await create({ title: 'Gone B' });
      const c = await create({ title: 'Gone C' });
      const added = issueSchema.parse(
        (await post(`/api/issues/${a.key}/relations`, { type: 'related', related_issue: b.key })).body,
      );
      const id = (added.relations[0] as IssueRelationEntry).id;
      expect((await del(`/api/issues/${c.key}/relations/${id}`)).status).toBe(404);
      expect((await del(`/api/issues/${a.key}/relations/${MISSING_ID}`)).status).toBe(404);
      expect((await del(`/api/issues/${a.key}/relations/not-an-id`)).status).toBe(400);
      expect((await del(`/api/issues/${a.key}/relations/${id}`)).status).toBe(200);
      expect((await del(`/api/issues/${a.key}/relations/${id}`)).status).toBe(404);
    });

    it('answers a retry with the same Idempotency-Key as the first delete, though the relation is gone', async () => {
      const a = await create({ title: 'Retry A' });
      const b = await create({ title: 'Retry B' });
      const added = issueSchema.parse(
        (await post(`/api/issues/${a.key}/relations`, { type: 'blocks', related_issue: b.key })).body,
      );
      const id = (added.relations[0] as IssueRelationEntry).id;
      const headers = { 'Idempotency-Key': 'relation-delete-1' };
      const first = await del(`/api/issues/${a.key}/relations/${id}`, 'member', headers);
      expect(first.status).toBe(200);
      const after = await maxSeq();
      const second = await del(`/api/issues/${a.key}/relations/${id}`, 'member', headers);
      expect(second.status).toBe(200);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(second.body.relations).toEqual([]);
      expect(await maxSeq()).toBe(after);
    });
  });

  describe('POST /api/issues/{idOrKey}/comments', () => {
    it('adds a comment by the person the token acts as, and writes its Activity', async () => {
      const issue = await create({ title: 'Commented' });
      const response = await post(`/api/issues/${issue.key}/comments`, { body: 'Hello from an agent' }, 'other');
      expect(response.status).toBe(201);
      expect(commentSchema.parse(response.body)).toMatchObject({
        body: 'Hello from an agent',
        author: { id: other },
        issue_id: issue.id,
      });
      expect((await post(`/api/issues/${issue.key}/comments`, { body: '   ' })).status).toBe(400);
      expect((await post(`/api/issues/${issue.key}/comments`, { body: 'x', extra: true })).status).toBe(400);
    });
  });

  describe('threads and reactions (#695)', () => {
    const put = (path: string, who = 'member') => http().put(path).set(bearer(who));
    const del = (path: string, who = 'member') => http().delete(path).set(bearer(who));
    const emoji = encodeURIComponent('👍');

    it('replies in a thread, resolves and reopens it, and shows both', async () => {
      const issue = await create({ title: 'Threaded' });
      const root = commentSchema.parse((await post(`/api/issues/${issue.key}/comments`, { body: 'Why?' })).body);
      const path = `/api/issues/${issue.key}/comments`;
      const reply = await post(path, { body: 'Because.', parent_id: root.id }, 'other');
      expect(reply.status).toBe(201);
      expect(commentSchema.parse(reply.body)).toMatchObject({ parent_id: root.id, resolved_at: null });
      const deeper = await post(path, { body: 'And?', parent_id: reply.body.id });
      expect([deeper.status, deeper.body.code]).toEqual([409, 'conflict']);

      const resolved = await put(`${path}/${root.id}/resolution`, 'other');
      expect(resolved.status).toBe(200);
      expect(commentSchema.parse(resolved.body)).toMatchObject({
        resolved_at: expect.any(String),
        resolved_by: { id: other },
      });
      const written = await maxSeq();
      expect((await put(`${path}/${root.id}/resolution`)).status).toBe(200);
      expect(await maxSeq()).toBe(written);
      expect((await put(`${path}/${reply.body.id}/resolution`)).status).toBe(409);

      const reopened = await del(`${path}/${root.id}/resolution`);
      expect(commentSchema.parse(reopened.body)).toMatchObject({ resolved_at: null, resolved_by: null });

      const elsewhere = await create({ title: 'Another one' });
      expect((await put(`/api/issues/${elsewhere.key}/comments/${root.id}/resolution`)).status).toBe(404);
      expect((await put(`${path}/${uuid7()}/resolution`)).status).toBe(404);
    });

    it('adds and removes the caller’s own emoji, on a comment and on the description', async () => {
      const issue = await create({ title: 'Reacted' });
      const root = commentSchema.parse((await post(`/api/issues/${issue.key}/comments`, { body: 'Ship it' })).body);
      const onComment = `/api/issues/${issue.key}/reactions/${emoji}?comment_id=${root.id}`;
      const onIssue = `/api/issues/${issue.id}/reactions/${encodeURIComponent('🚀')}`;

      expect((await put(onComment)).body).toEqual({
        reactions: [{ emoji: '👍', count: 1, users: [expect.objectContaining({ id: member })] }],
      });
      expect((await put(onComment)).body.reactions[0]).toMatchObject({ count: 1 });
      expect((await put(onComment, 'other')).body.reactions[0]).toMatchObject({ count: 2 });
      expect((await put(onIssue)).body.reactions).toEqual([expect.objectContaining({ emoji: '🚀', count: 1 })]);

      const read = issueDetailSchema.parse((await get(`/api/issues/${issue.key}`)).body);
      expect(read.reactions.map((entry) => [entry.emoji, entry.count])).toEqual([['🚀', 1]]);
      expect(read.comments.items[0]?.reactions.map((entry) => [entry.emoji, entry.count])).toEqual([['👍', 2]]);

      expect((await del(onComment)).body.reactions[0]).toMatchObject({ count: 1, users: [{ id: other }] });
      expect((await del(onComment)).status).toBe(200);
      expect((await put(`/api/issues/${issue.key}/reactions/nope`)).status).toBe(400);
      expect((await put(`/api/issues/${issue.key}/reactions/${emoji}?comment_id=${uuid7()}`)).status).toBe(404);
    });
  });

  describe('GET /api/issues/{idOrKey}/comments', () => {
    it('pages the comments, oldest first, and refuses a cursor that is not a comments cursor with 400, never a 500', async () => {
      const issue = await create({ title: 'Many comments' });
      for (const text of ['a', 'b', 'c']) await post(`/api/issues/${issue.id}/comments`, { body: text });
      const first = commentPageSchema.parse((await get(`/api/issues/${issue.id}/comments?limit=2`)).body);
      expect(first.items.map((entry) => entry.body)).toEqual(['a', 'b']);
      const rest = commentPageSchema.parse(
        (await get(`/api/issues/${issue.id}/comments?cursor=${first.next_cursor}`)).body,
      );
      expect(rest.items.map((entry) => entry.body)).toEqual(['c']);
      const listCursor = (await get(`${base()}/issues?limit=1&sort=priority`)).body.next_cursor;
      const forged = (key: string, sort = 'created_at') =>
        Buffer.from(JSON.stringify({ sort, order: 'asc', key, id: issue.id })).toString('base64url');
      for (const cursor of [
        listCursor,
        forged('3', 'priority'),
        forged('not a time'),
        forged("2026-01-01'; drop table issue; --"),
        'garbage',
      ]) {
        const response = await get(`/api/issues/${issue.id}/comments?cursor=${cursor}`);
        expect(response.status, String(cursor)).toBe(400);
      }
    });
  });

  describe('GET /api/issues/{idOrKey}/activity', () => {
    it('pages the Activity, oldest first, and refuses a cursor of another route with 400', async () => {
      const issue = await create({ title: 'Much activity' });
      await patch(`/api/issues/${issue.id}`, { status: 'todo', priority: 'low' });
      const first = activityPageSchema.parse((await get(`/api/issues/${issue.id}/activity?limit=2`)).body);
      expect(first.items.map((entry) => entry.kind)).toEqual(['issue_created', 'status_changed']);
      const rest = activityPageSchema.parse(
        (await get(`/api/issues/${issue.id}/activity?cursor=${first.next_cursor}`)).body,
      );
      expect(rest.items.map((entry) => entry.kind)).toEqual(['priority_changed']);
      const listCursor = (await get(`${base()}/issues?limit=1&sort=due_date`)).body.next_cursor;
      expect((await get(`/api/issues/${issue.id}/activity?cursor=${listCursor}`)).status).toBe(400);
    });

    it('reads a cycle_rollover entry as a line with the cycle, and names no cycle of a team the caller can’t see', async () => {
      const issue = await create({ title: 'Rolled over' });
      const rollover = (from: string, to: string) =>
        database.db
          .insert(activityEvent)
          .values({ issueId: issue.id, actorId: owner, kind: 'cycle_rollover', data: { from, to } });
      await rollover(cycles.current, cycles.next);
      await rollover(cycles.next, cycles.current);
      await rollover(cycles.next, cycles.hidden);

      const numbers = new Map(
        (await database.db.select({ id: cycle.id, number: cycle.number }).from(cycle)).map((row) => [
          row.id,
          row.number,
        ]),
      );
      const current = { number: numbers.get(cycles.current) as number, name: 'Launch' };
      const next = { number: numbers.get(cycles.next) as number, name: null };
      const page = activityPageSchema.parse((await get(`/api/issues/${issue.id}/activity`)).body);
      expect(page.items.filter((entry) => entry.kind === 'cycle_rollover').map((entry) => entry.rollover)).toEqual([
        { from: current, to: next, text: `Moved to Cycle ${next.number} (rollover)` },
        { from: next, to: current, text: 'Moved to Launch (rollover)' },
        { from: next, to: null, text: 'Moved to the next cycle (rollover)' },
      ]);
      expect(page.items[0]?.rollover).toBeNull();
    });
  });

  describe('PATCH /api/issues/{idOrKey}, the cycle', () => {
    it('sets and clears the cycle of an issue with issue.set_cycle, writing a cycle_changed entry each time', async () => {
      const issue = await create({ title: 'Cycle me' });
      const set = await patch(`/api/issues/${issue.key}`, { cycle_id: cycles.current });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(issueSchema.parse(set.body).cycle).toMatchObject({ id: cycles.current, current: true });
      const moved = await patch(`/api/issues/${issue.id}`, { cycle_id: cycles.next });
      expect(moved.body.cycle).toMatchObject({ id: cycles.next, current: false });
      const cleared = await patch(`/api/issues/${issue.id}`, { cycle_id: null });
      expect(cleared.body.cycle).toBeNull();
      // Putting it back where it is writes nothing more.
      expect((await patch(`/api/issues/${issue.id}`, { cycle_id: null })).status).toBe(200);
      const entries = await database.db
        .select({ kind: activityEvent.kind, data: activityEvent.data })
        .from(activityEvent)
        .where(and(eq(activityEvent.issueId, issue.id), eq(activityEvent.kind, 'cycle_changed')))
        .orderBy(asc(activityEvent.createdAt), asc(activityEvent.id));
      expect(entries.map((entry) => entry.data)).toEqual([
        { from: null, to: cycles.current },
        { from: cycles.current, to: cycles.next },
        { from: cycles.next, to: null },
      ]);
    });

    it('is 409 for a cycle of another team to a person who sees both teams, 404 to one who does not, and 400 for a bad id', async () => {
      const issue = await create({ title: 'Wrong cycle' });
      const both = await patch(`/api/issues/${issue.id}`, { cycle_id: cycles.hidden }, 'owner');
      expect(both.status, JSON.stringify(both.body)).toBe(409);
      const hidden = await patch(`/api/issues/${issue.id}`, { cycle_id: cycles.hidden });
      const missing = await patch(`/api/issues/${issue.id}`, { cycle_id: uuid7() });
      expect(hidden.status).toBe(404);
      expect({ ...hidden.body, requestId: null }).toEqual({ ...missing.body, requestId: null });
      expect((await patch(`/api/issues/${issue.id}`, { cycle_id: 'nope' })).status).toBe(400);
      expect((await get(`/api/issues/${issue.id}`)).body.cycle).toBeNull();
    });

    it('stops at the cycle when the earlier fields are fine, and leaves them changed', async () => {
      const issue = await create({ title: 'Partial cycle' });
      const response = await patch(`/api/issues/${issue.id}`, { priority: 'urgent', cycle_id: cycles.hidden }, 'owner');
      expect(response.status).toBe(409);
      expect((await get(`/api/issues/${issue.id}`)).body).toMatchObject({ priority: 'urgent', cycle: null });
    });
  });

  describe('the team statuses (#714)', () => {
    const addStatus = async (name: string, forTeam = teamId) => {
      const [row] = await database.db
        .insert(teamStatus)
        .values({ workspaceId, teamId: forTeam, category: 'in_progress', name, color: 'purple', position: 1 })
        .returning({ id: teamStatus.id });
      if (!row) throw new Error('No status');
      return row.id;
    };

    it('lists them, sets one by id and says which an issue has', async () => {
      const qa = await addStatus('In QA');
      const catalog = statusListSchema.parse((await get(`${base()}/statuses`)).body);
      expect(catalog.team_statuses).toContainEqual({
        id: qa,
        team_id: teamId,
        category: 'in_progress',
        name: 'In QA',
        color: 'purple',
      });

      const made = await create({ title: 'Checked', status_id: qa });
      expect(made).toMatchObject({ status: 'in_progress', status_id: qa, status_name: 'In QA' });

      const done = await patch(`/api/issues/${made.id}`, { status: 'done' });
      expect(done.body).toMatchObject({ status: 'done', status_name: 'Done' });
      const back = await patch(`/api/issues/${made.id}`, { status_id: qa });
      expect(back.body).toMatchObject({ status: 'in_progress', status_id: qa });
    });

    it('is 400 for a status the team does not have, and for both a status and an id', async () => {
      const made = await create({ title: 'Kept' });
      const other = await createTeam(database.db, { workspaceId });
      const elsewhere = await addStatus('Elsewhere', other.id);
      expect((await patch(`/api/issues/${made.id}`, { status_id: elsewhere })).status).toBe(400);
      expect((await post(`${base()}/issues`, { title: 'No', team_id: teamId, status_id: elsewhere })).status).toBe(400);
      expect((await patch(`/api/issues/${made.id}`, { status: 'done', status_id: elsewhere })).status).toBe(400);
      expect((await get(`/api/issues/${made.id}`)).body).toMatchObject({ status: 'backlog', status_name: 'Backlog' });
    });
  });

  describe('the estimate (POST, PATCH and GET)', () => {
    const giveScale = (estimateScale: 'none' | 'fibonacci') =>
      database.db.update(team).set({ estimateScale }).where(eq(team.id, teamId));
    afterAll(() => giveScale('none'));

    it('takes a value of the team’s scale on create and update, answers it, and names the scale with the teams', async () => {
      await giveScale('fibonacci');
      const issue = await create({ title: 'Sized', estimate: 3 });
      expect(issue.estimate).toBe(3);
      const set = await patch(`/api/issues/${issue.key}`, { estimate: 8 });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(issueSchema.parse(set.body).estimate).toBe(8);
      expect((await patch(`/api/issues/${issue.id}`, { estimate: null })).body.estimate).toBeNull();
      const teams = teamListSchema.parse((await get(`${base()}/teams`)).body).teams;
      expect(teams.find((entry) => entry.id === teamId)?.estimate_scale).toBe('fibonacci');
    });

    it('is 400 for a value off the scale and for a number that is no estimate', async () => {
      await giveScale('fibonacci');
      const issue = await create({ title: 'Unsized' });
      expect((await patch(`/api/issues/${issue.id}`, { estimate: 4 })).status).toBe(400);
      expect((await patch(`/api/issues/${issue.id}`, { estimate: 0 })).status).toBe(400);
      expect((await get(`/api/issues/${issue.id}`)).body.estimate).toBeNull();
      // Unlike a create queued offline, which drops the estimate and keeps the issue: a request is refused whole.
      const sized = await post(`${base()}/issues`, { project_id: projectId, title: 'Off the scale', estimate: 4 });
      expect(sized.status, JSON.stringify(sized.body)).toBe(400);
    });
  });

  describe('GET /api/workspaces/{workspaceId}/cycles', () => {
    it('lists the cycles of the teams the person sees, newest first, with whether each is running', async () => {
      const list = cycleListSchema.parse((await get(`${base()}/cycles`)).body).cycles;
      expect(list.map((entry) => entry.id)).toEqual([cycles.next, cycles.current, cycles.past]);
      expect(list.map((entry) => entry.number)).toEqual([3, 2, 1]);
      expect(list.map((entry) => entry.current)).toEqual([false, true, false]);
      expect(list.every((entry) => entry.team_id === teamId)).toBe(true);
      expect(list.find((entry) => entry.id === cycles.current)).toMatchObject({
        name: 'Launch',
        starts_on: addDays(today, -2),
        ends_on: addDays(today, 11),
      });
    });

    it('narrows to the running cycles, to the others, and to teams; a team the person does not see is an empty list', async () => {
      const ids = async (query: string, who = 'member') =>
        cycleListSchema.parse((await get(`${base()}/cycles?${query}`, who)).body).cycles.map((entry) => entry.id);
      expect(await ids('current=true')).toEqual([cycles.current]);
      expect(await ids('current=false')).toEqual([cycles.next, cycles.past]);
      expect(await ids(`team_id=${teamId}`)).toEqual([cycles.next, cycles.current, cycles.past]);
      expect(await ids(`team_id=${hiddenTeamId}`)).toEqual([]);
      expect(await ids(`team_id=${hiddenTeamId}`, 'owner')).toEqual([cycles.hidden]);
      expect(await ids(`team_id=${teamId},${hiddenTeamId}&current=true`, 'owner')).toEqual(
        expect.arrayContaining([cycles.current, cycles.hidden]),
      );
      expect(await ids('current=true', 'owner')).toHaveLength(2);
    });

    it('is 400 for a team id or a current that is not valid, 401 without a token, and 404 for a workspace the person is not in', async () => {
      for (const query of ['team_id=nope', 'current=maybe', 'nope=1']) {
        expect((await get(`${base()}/cycles?${query}`)).status, query).toBe(400);
      }
      expect((await http().get(`${base()}/cycles`)).status).toBe(401);
      expect((await get(`/api/workspaces/${uuid7()}/cycles`)).status).toBe(404);
    });
  });

  describe('GET /api/workspaces/{workspaceId}/teams', () => {
    it('lists the teams the person may see with the Triage project of each', async () => {
      const teams = teamListSchema.parse((await get(`${base()}/teams`)).body).teams;
      expect(teams.map((entry) => entry.id)).toContain(teamId);
      expect(teams.find((entry) => entry.id === teamId)?.default_project_id).toBe(triageId);
    });
  });

  describe('GET /api/workspaces/{workspaceId}/projects', () => {
    it('lists the projects with their access and whether they are archived, narrowed by team', async () => {
      const projects = projectListSchema.parse((await get(`${base()}/projects?team_id=${teamId}`)).body).projects;
      expect(projects.map((entry) => entry.prefix)).toEqual(expect.arrayContaining(['API', 'MOV']));
      expect(projects.every((entry) => entry.team_id === teamId && entry.access === 'public' && !entry.archived)).toBe(
        true,
      );
    });
  });

  describe('GET /api/workspaces/{workspaceId}/members', () => {
    it('lists the current members with their role, and not someone who has left', async () => {
      const gone = (await createWorkspaceMember(database.db, { workspaceId, removedAt: new Date() })).userId;
      const members = memberListSchema.parse((await get(`${base()}/members`)).body).members;
      expect(members.map((entry) => entry.user_id).sort()).toEqual([owner, member, other].sort());
      expect(members.map((entry) => entry.user_id)).not.toContain(gone);
      expect(members.find((entry) => entry.user_id === owner)?.role).toBe('owner');
    });
  });

  describe('POST /api/workspaces/{workspaceId}/labels', () => {
    it('makes a label that an issue can use, answers 201 and refuses a name that is used, ignoring case', async () => {
      const made = await post(`${base()}/labels`, { name: '  Infra  ', color: 'green' });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const created = labelRefSchema.parse(made.body);
      expect(created).toMatchObject({ name: 'Infra', color: 'green' });
      expect(labelListSchema.parse((await get(`${base()}/labels`)).body).labels.map((entry) => entry.id)).toContain(
        created.id,
      );
      const issue = await create({ title: 'Uses the new label', label_ids: [created.id] });
      expect(issue.labels.map((entry) => entry.name)).toEqual(['Infra']);

      const again = await post(`${base()}/labels`, { name: 'INFRA', color: 'red' });
      expect(again.status).toBe(409);
      expect(apiErrorSchema.parse(again.body).code).toBe('conflict');
    });

    it('is 400 for a colour or a name that is not valid, and 403 for a read token', async () => {
      for (const body of [{ name: 'x', color: 'pink' }, { name: '', color: 'red' }, { name: 'x' }, { color: 'red' }]) {
        const response = await post(`${base()}/labels`, body);
        expect(response.status, JSON.stringify(body)).toBe(400);
        expect(apiErrorSchema.parse(response.body).code).toBe('validation_failed');
      }
      const readOnly = await http()
        .post(`${base()}/labels`)
        .set(bearer('member', 'read'))
        .send({ name: 'Nope', color: 'red' });
      expect(readOnly.status).toBe(403);
    });

    it('gives a retried request with the same Idempotency-Key the first label, and makes one', async () => {
      const key = { 'Idempotency-Key': 'label-retry-1' };
      const first = await post(`${base()}/labels`, { name: 'Retried', color: 'blue' }, 'member', key);
      const second = await post(`${base()}/labels`, { name: 'Retried', color: 'blue' }, 'member', key);
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(second.body.id).toBe(first.body.id);
      const labels = labelListSchema.parse((await get(`${base()}/labels`)).body).labels;
      expect(labels.filter((entry) => entry.name === 'Retried')).toHaveLength(1);
    });
  });

  describe('POST /api/workspaces/{workspaceId}/teams/{teamId}/statuses', () => {
    const path = () => `${base()}/teams/${teamId}/statuses`;

    it('adds a status for an owner, once per Idempotency-Key, and refuses a used name', async () => {
      const key = { 'Idempotency-Key': 'status-retry-1' };
      const body = { name: ' Verifying ', category: 'in_review' };
      const made = await post(path(), body, 'owner', key);
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const created = teamStatusRefSchema.parse(made.body);
      expect(created).toMatchObject({ team_id: teamId, category: 'in_review', name: 'Verifying', color: null });
      const again = await post(path(), body, 'owner', key);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body.id).toBe(created.id);
      const catalog = statusListSchema.parse((await get(`${base()}/statuses`)).body);
      expect(catalog.team_statuses.filter((row) => row.name === 'Verifying')).toHaveLength(1);

      const taken = await post(path(), { name: 'VERIFYING', category: 'todo' }, 'owner');
      expect(taken.status).toBe(409);
    });

    it('is 403 for a member and for a read token, and 400 for what is not a status', async () => {
      expect((await post(path(), { name: 'Mine', category: 'todo' })).status).toBe(403);
      const readOnly = await http().post(path()).set(bearer('owner', 'read')).send({ name: 'Mine', category: 'todo' });
      expect(readOnly.status).toBe(403);
      for (const body of [{ name: '', category: 'todo' }, { name: 'x' }, { name: 'x', category: 'doing' }]) {
        expect((await post(path(), body, 'owner')).status, JSON.stringify(body)).toBe(400);
      }
    });
  });

  describe('GET /api/workspaces/{workspaceId}/labels', () => {
    it('lists the labels by name', async () => {
      // The tests above make labels of their own, so the two of the setup are among them.
      const names = labelListSchema.parse((await get(`${base()}/labels`)).body).labels.map((entry) => entry.name);
      expect(names).toEqual(expect.arrayContaining(['Bug', 'Docs']));
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
    });
  });

  describe('GET /api/workspaces/{workspaceId}/statuses', () => {
    it('lists the statuses in workflow order and the priorities, highest first', async () => {
      const statuses = statusListSchema.parse((await get(`${base()}/statuses`)).body);
      expect(statuses.statuses.map((entry) => entry.id)).toEqual([
        'triage',
        'backlog',
        'todo',
        'in_progress',
        'in_review',
        'done',
        'canceled',
        'duplicate',
      ]);
      expect(statuses.priorities.map((entry) => entry.id)).toEqual(['urgent', 'high', 'medium', 'low', 'none']);
    });
  });

  describe('GET /api/workspaces/{workspaceId}/search', () => {
    it('ranks as the command menu does: key, then title, then description, then comment, with a snippet', async () => {
      const keyed = await create({ title: 'Needle in a haystack' });
      const titled = await create({ title: 'Haystack needle first', description: 'nothing' });
      const described = await create({
        title: 'Something else',
        description: 'a very long text with the word needle somewhere inside it',
      });
      const commented = await create({ title: 'Quiet issue', description: 'plain' });
      await post(`/api/issues/${commented.key}/comments`, { body: 'we found a Needle in the thread' });
      const found = searchResultSchema.parse((await get(`${base()}/search?q=needle`)).body).items;
      expect(found.map((hit) => hit.issue.id)).toEqual([keyed.id, titled.id, described.id, commented.id]);
      expect(found.map((hit) => hit.match?.field ?? null)).toEqual([null, null, 'description', 'comment']);
      expect(found[2]?.match?.snippet).toContain('needle');
      expect(found[3]?.match?.snippet).toContain('Needle');
      // The ranges are where the word is in the snippet, for a client to mark it.
      for (const hit of [found[2], found[3]]) {
        const marks = hit?.match?.ranges?.map(({ start, end }) => hit.match?.snippet.slice(start, end).toLowerCase());
        expect(marks).toEqual(['needle']);
      }
      const byKey = searchResultSchema.parse((await get(`${base()}/search?q=${keyed.key.toLowerCase()}`)).body).items;
      expect(byKey[0]?.issue.id).toBe(keyed.id);
      const byNumber = searchResultSchema.parse((await get(`${base()}/search?q=${keyed.number}`)).body).items;
      expect(byNumber.map((hit) => hit.issue.id)).toContain(keyed.id);
      expect((await get(`${base()}/search?q=${encodeURIComponent('Zażółć')}`)).body.items).toEqual([]);
      expect((await get(`${base()}/search?q=needle&limit=2`)).body.items).toHaveLength(2);
      expect((await get(`${base()}/search?q=`)).status).toBe(400);
      // A search has at most 8 words: each one is another scan of every visible text.
      expect((await get(`${base()}/search?q=${'a b c d e f g h'.split(' ').join('+')}`)).status).toBe(200);
      expect((await get(`${base()}/search?q=${'a b c d e f g h i'.split(' ').join('+')}`)).status).toBe(400);
      expect((await get(`${base()}/issues?q=${'a b c d e f g h i'.split(' ').join('+')}`)).status).toBe(400);
      // A whole key is on top even when the key is in the text of very many issues.
      expect((await get(`${base()}/search?q=${keyed.key.toLowerCase()}`)).body.items[0].issue.id).toBe(keyed.id);
      expect((await get(`${base()}/search`)).status).toBe(400);
    });
  });

  describe('input the database can not hold', () => {
    it('is 400 for U+0000 in a search, a year 0000 and a cursor with a day that does not exist, never a 500', async () => {
      const issue = await create({ title: 'Boundaries' });
      for (const path of [`${base()}/issues?q=a%00b`, `${base()}/search?q=a%00b`]) {
        expect((await get(path)).status, path).toBe(400);
      }
      expect((await patch(`/api/issues/${issue.id}`, { due_date: '0000-01-01' })).status).toBe(400);
      expect(
        (await post(`${base()}/issues`, { title: 'x', project_id: projectId, due_date: '0000-12-31' })).status,
      ).toBe(400);
      expect((await patch(`/api/issues/${issue.id}`, { due_date: '0001-01-01' })).status).toBe(200);
      const forged = (sort: string, order: string, key: string) =>
        Buffer.from(JSON.stringify({ sort, order, key, id: issue.id })).toString('base64url');
      for (const [sort, order, key] of [
        ['due_date', 'asc', '2026-02-30'],
        ['due_date', 'asc', '0000-01-01'],
        ['due_date', 'asc', '-infinity'],
        ['due_date', 'desc', 'infinity'],
        ['updated_at', 'desc', '2026-13-01 00:00:00+00'],
        ['updated_at', 'desc', '0000-01-01 00:00:00+00'],
        ['created_at', 'desc', '2026-01-01 25:00:00+00'],
        ['created_at', 'desc', '2026-01-01 00:00:00+99'],
      ] as const) {
        const response = await get(`${base()}/issues?sort=${sort}&order=${order}&cursor=${forged(sort, order, key)}`);
        expect(response.status, key).toBe(400);
      }
      for (const key of ['2026-02-30 00:00:00+00', '2026-01-01 00:61:00+00']) {
        const cursor = Buffer.from(JSON.stringify({ sort: 'created_at', order: 'asc', key, id: issue.id }));
        const response = await get(`/api/issues/${issue.id}/comments?cursor=${cursor.toString('base64url')}`);
        expect(response.status, key).toBe(400);
      }
    });
  });

  describe('sort=due_date', () => {
    it('keeps the issues without a date last in both orders, page by page', async () => {
      const parent = await create({ title: 'Dated parent' });
      const dates = [null, '2031-05-01', null, '2031-01-01', '2031-03-01'];
      for (const [index, due_date] of dates.entries()) {
        await create({ title: `Dated ${index}`, parent_id: parent.id, due_date });
      }
      for (const [order, expected] of [
        ['asc', ['2031-01-01', '2031-03-01', '2031-05-01', null, null]],
        ['desc', ['2031-05-01', '2031-03-01', '2031-01-01', null, null]],
      ] as const) {
        const seen: (string | null)[] = [];
        let cursor: string | null = null;
        do {
          const page = issuePageSchema.parse(
            (
              await get(
                `${base()}/issues?parent_id=${parent.id}&sort=due_date&order=${order}&limit=2` +
                  (cursor ? `&cursor=${cursor}` : ''),
              )
            ).body,
          );
          seen.push(...page.items.map((entry) => entry.due_date));
          cursor = page.next_cursor;
        } while (cursor);
        expect(seen, order).toEqual(expected);
      }
    });
  });

  describe('the search of the text', () => {
    it('looks at the first 50,000 characters of a description, in the list and the search alike, and at eight words', async () => {
      const far = await create({ title: 'Far word', description: `${'x '.repeat(27_500)}zebrafish` });
      const near = await create({ title: 'Near word', description: `zebrafish ${'x '.repeat(27_500)}` });
      const list = (await get(`${base()}/issues?q=zebrafish&limit=100`)).body.items.map(
        (entry: { id: string }) => entry.id,
      );
      const found = (await get(`${base()}/search?q=zebrafish`)).body.items.map(
        (hit: { issue: { id: string } }) => hit.issue.id,
      );
      expect(list).toEqual([near.id]);
      expect(found).toEqual([near.id]);
      expect(list).not.toContain(far.id);
      const eight = await get(`${base()}/search?q=${encodeURIComponent('zebrafish near word x x2 x3 x4 x5')}`);
      expect(eight.status).toBe(200);
    });

    it('finds the same issues however many times a word is repeated', async () => {
      const once = await get(`${base()}/issues?q=needle&limit=100`);
      const many = await get(`${base()}/issues?q=needle+needle+needle&limit=100`);
      expect(many.body.items.map((entry: { id: string }) => entry.id)).toEqual(
        once.body.items.map((entry: { id: string }) => entry.id),
      );
    });
  });

  describe('Idempotency-Key', () => {
    it('keeps the results of API writes under a client id that no push can use', async () => {
      const pushAsOther = (clientId: string) =>
        http()
          .post('/api/sync/push')
          .set(TEST_USER_HEADER, other)
          .send({
            protocol_version: 1,
            workspace_id: workspaceId,
            client_id: clientId,
            mutations: [{ mutation_id: uuid7(), name: 'test.unknown', args: {} }],
          });
      await pushAsOther(apiClientId(member)).expect(400);
      // The former id is an ordinary client id: a push may use it, and it has no effect on the API.
      await pushAsOther(formerClientId(member)).expect(200);
      await create({ title: 'Still written' });
    });

    it('meets the answer the former release stored after the rows were copied', async () => {
      const issue = await create({ title: 'Handled by the old API', status: 'todo' });
      const patchKey = { 'Idempotency-Key': 'late-old-patch' };
      const createKey = { 'Idempotency-Key': 'late-old-create' };
      const body = { title: 'Late', project_id: projectId };
      expect((await patch(`/api/issues/${issue.id}`, { status: 'done' }, 'member', patchKey)).status).toBe(200);
      const first = await post(`${base()}/issues`, body, 'member', createKey);
      expect(first.status).toBe(201);
      // What the former release wrote is under its client id only.
      await database.db
        .update(clientMutationResult)
        .set({ clientId: formerClientId(member) })
        .where(eq(clientMutationResult.clientId, apiClientId(member)));
      expect((await patch(`/api/issues/${issue.id}`, { status: 'in_progress' })).status).toBe(200);

      const patched = await patch(`/api/issues/${issue.id}`, { status: 'done' }, 'member', patchKey);
      expect(patched.status, JSON.stringify(patched.body)).toBe(200);
      expect(patched.body.status).toBe('in_progress');
      expect(patched.headers['idempotent-replayed']).toBe('true');
      const created = await post(`${base()}/issues`, body, 'member', createKey);
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body.id).toBe(first.body.id);
      const reused = await post(`${base()}/issues`, { ...body, title: 'Other' }, 'member', createKey);
      expect(reused.status).toBe(422);
      await database.db.delete(clientMutationResult).where(eq(clientMutationResult.clientId, formerClientId(member)));
    });

    it('copies stored results to the new client id, so a retry gets its first answer from either API', async () => {
      const headers = { 'Idempotency-Key': 'moved-client-1' };
      const body = { title: 'Written before the move', project_id: projectId };
      const first = await post(`${base()}/issues`, body, 'member', headers);
      expect(first.status).toBe(201);
      // The rows as the API stored them before, and a row of another person under the same id.
      await database.db
        .update(clientMutationResult)
        .set({ clientId: formerClientId(member) })
        .where(eq(clientMutationResult.clientId, apiClientId(member)));
      const foreign = uuid7();
      await database.db.insert(clientMutationResult).values({
        clientId: formerClientId(member),
        mutationId: foreign,
        userId: other,
        name: 'test.unknown',
        outcome: 'rejected',
        result: {},
      });

      const stored = (clientId: string) =>
        database.db
          .select()
          .from(clientMutationResult)
          .where(and(eq(clientMutationResult.clientId, clientId), eq(clientMutationResult.userId, member)))
          .orderBy(clientMutationResult.mutationId);
      const before = await stored(formerClientId(member));
      expect(before.length).toBeGreaterThan(0);

      const migration = new URL('../../migrations/0032_move-api-client-ids.sql', import.meta.url);
      await database.db.execute(sql.raw(await readFile(migration, 'utf8')));

      // What the API that is still serving reads stays as it was; the new one reads a copy, as old.
      expect(await stored(formerClientId(member))).toEqual(before);
      expect(await stored(apiClientId(member))).toEqual(
        before.map((row) => ({ ...row, clientId: apiClientId(member) })),
      );

      const second = await post(`${base()}/issues`, body, 'member', headers);
      expect(second.status).toBe(201);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(second.body.id).toBe(first.body.id);
      const untouched = await database.db
        .select({ clientId: clientMutationResult.clientId })
        .from(clientMutationResult)
        .where(eq(clientMutationResult.mutationId, foreign));
      expect(untouched).toEqual([{ clientId: formerClientId(member) }]);
      // The former rows go with the cleanup job; here, so that the tests after this one see the person's own client.
      await database.db.delete(clientMutationResult).where(eq(clientMutationResult.clientId, formerClientId(member)));
    });

    it('gives a retried create the first answer and creates nothing more', async () => {
      const key = 'retry-create-1';
      const before = await maxSeq();
      const first = await post(`${base()}/issues`, { title: 'Once', project_id: projectId }, 'member', {
        'Idempotency-Key': key,
      });
      expect(first.status).toBe(201);
      expect(first.headers['idempotent-replayed']).toBeUndefined();
      const afterFirst = await maxSeq();
      expect(afterFirst).toBeGreaterThan(before);
      const second = await post(`${base()}/issues`, { title: 'Once', project_id: projectId }, 'member', {
        'Idempotency-Key': key,
      });
      expect(second.status).toBe(201);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(second.body.id).toBe(first.body.id);
      expect(second.body.key).toBe(first.body.key);
      expect(await maxSeq()).toBe(afterFirst);
      expect(
        (await get(`${base()}/issues?q=once&limit=100`)).body.items.filter(
          (entry: { title: string }) => entry.title === 'Once',
        ),
      ).toHaveLength(1);
      // The same key from another person is another request.
      const third = await post(`${base()}/issues`, { title: 'Once', project_id: projectId }, 'other', {
        'Idempotency-Key': key,
      });
      expect(third.body.id).not.toBe(first.body.id);
    });

    it('gives a retried update, comment and label change the first answer too', async () => {
      const issue = await create({ title: 'Retry me' });
      const before = await maxSeq();
      for (const [index, send] of [
        () =>
          patch(`/api/issues/${issue.id}`, { status: 'done', title: 'Retried' }, 'member', {
            'Idempotency-Key': 'k-patch',
          }),
        () => post(`/api/issues/${issue.id}/comments`, { body: 'once' }, 'member', { 'Idempotency-Key': 'k-comment' }),
        () => post(`/api/issues/${issue.id}/labels`, { label_id: labelId }, 'member', { 'Idempotency-Key': 'k-label' }),
      ].entries()) {
        const first = await send();
        expect(first.status, String(index)).toBeLessThan(300);
        const mid = await maxSeq();
        const again = await send();
        expect(again.status, String(index)).toBe(first.status);
        expect(again.body, String(index)).toEqual(first.body);
        expect(again.headers['idempotent-replayed']).toBe('true');
        expect(await maxSeq()).toBe(mid);
      }
      expect(await maxSeq()).toBeGreaterThan(before);
      expect((await get(`/api/issues/${issue.id}/comments`)).body.items).toHaveLength(1);
    });

    it('replays a rejection too, and marks the answer as replayed', async () => {
      const issue = await create({ title: 'Reject me', description: 'x' });
      const send = () =>
        patch(`/api/issues/${issue.id}`, { description: 'y', description_version: 5 }, 'member', {
          'Idempotency-Key': 'k-reject',
        });
      const rejected = await send();
      expect(rejected.status).toBe(409);
      expect(rejected.body.current_version).toBe(0);
      expect(rejected.headers['idempotent-replayed']).toBeUndefined();
      const again = await send();
      expect(again.body).toMatchObject({ code: 'conflict', current_version: 0 });
      expect(again.headers['idempotent-replayed']).toBe('true');
    });

    it('is 422 and writes nothing for a key sent again with another target or body, on every write', async () => {
      const issue = await create({ title: 'First target' });
      const second = await create({ title: 'Second target' });
      const key = (name: string) => ({ 'Idempotency-Key': `reuse-${name}` });
      const made = async (path: string, body: object, name: string) => {
        const response = await post(path, body, 'member', key(name));
        expect(response.status, JSON.stringify(response.body)).toBeLessThan(300);
        return response.body;
      };
      const created = await made(`${base()}/issues`, { title: 'Keyed', project_id: projectId }, 'create');
      const comment = await made(`/api/issues/${issue.id}/comments`, { body: 'note' }, 'comment');
      const label = await made(`${base()}/labels`, { name: 'Keyed label', color: 'red' }, 'label');
      await made(`/api/issues/${issue.id}/labels`, { label_id: labelId }, 'add');
      await made(`/api/issues/${issue.id}/relations`, { type: 'blocks', related_issue: second.key }, 'relate');
      expect((await patch(`/api/issues/${issue.id}`, { status: 'done' }, 'member', key('status'))).status).toBe(200);

      const before = await maxSeq();
      // [what is sent again, what the 422 says the first request made: only a create with the same target]
      const reused: readonly [() => ReturnType<typeof post>, string | undefined][] = [
        [
          () => post(`${base()}/issues`, { title: 'Other', project_id: projectId }, 'member', key('create')),
          created.id,
        ],
        [() => post(`/api/issues/${issue.id}/comments`, { body: 'other' }, 'member', key('comment')), comment.id],
        [() => post(`/api/issues/${second.id}/comments`, { body: 'note' }, 'member', key('comment')), undefined],
        [() => post(`${base()}/labels`, { name: 'Another', color: 'red' }, 'member', key('label')), label.id],
        [() => post(`/api/issues/${second.id}/labels`, { label_id: labelId }, 'member', key('add')), undefined],
        [() => post(`/api/issues/${issue.id}/labels`, { label_id: otherLabelId }, 'member', key('add')), undefined],
        [
          () => http().delete(`/api/issues/${issue.id}/labels/${labelId}`).set(bearer('member')).set(key('add')),
          undefined,
        ],
        [
          () =>
            post(
              `/api/issues/${issue.id}/relations`,
              { type: 'related', related_issue: second.key },
              'member',
              key('relate'),
            ),
          undefined,
        ],
        [() => patch(`/api/issues/${second.id}`, { status: 'done' }, 'member', key('status')), undefined],
        [() => patch(`/api/issues/${issue.id}`, { status: 'todo' }, 'member', key('status')), undefined],
        // A field more is another request too.
        [
          () => patch(`/api/issues/${issue.id}`, { status: 'done', priority: 'low' }, 'member', key('status')),
          undefined,
        ],
        // And so is another operation with the same key.
        [() => post(`/api/issues/${issue.id}/comments`, { body: 'note' }, 'member', key('status')), undefined],
      ];
      for (const [index, [send, resourceId]] of reused.entries()) {
        const response = await send();
        expect(response.status, `${index} ${JSON.stringify(response.body)}`).toBe(422);
        const body = apiErrorSchema.parse(response.body);
        expect(body.code, String(index)).toBe('idempotency_key_reused');
        expect(body.resource_id, String(index)).toBe(resourceId);
      }
      expect(await maxSeq()).toBe(before);
      // The same request still gets its answer, whatever the order of its keys and labels.
      const same = await post(`${base()}/issues`, { project_id: projectId, title: ' Keyed ' }, 'member', key('create'));
      expect(same.body.id).toBe(created.id);
      expect(same.headers['idempotent-replayed']).toBe('true');
      expect(await maxSeq()).toBe(before);
    });

    it('creates under a spare id when the id the key gives is taken', async () => {
      const db = database.db;
      const issue = await create({ title: 'Target of a comment' });
      const rowId = (key: string, row: string) => new RequestIds(member, key).row(row);
      // Rows of another member already have the ids the keys give.
      await createIssue(db, { id: rowId('held-issue', 'issue'), projectId, creatorId: other });
      await createComment(db, { id: rowId('held-comment', 'comment'), issueId: issue.id, authorId: other });
      const elsewhere = (await createWorkspace(db)).id;
      await createLabel(db, { id: rowId('held-label', 'label'), workspaceId: elsewhere, name: 'Held' });

      for (const [path, body, key, changed, row] of [
        [`${base()}/issues`, { title: 'Mine', project_id: projectId }, 'held-issue', { title: 'Other' }, 'issue'],
        [`/api/issues/${issue.id}/comments`, { body: 'mine' }, 'held-comment', { body: 'other' }, 'comment'],
        [`${base()}/labels`, { name: 'Mine', color: 'red' }, 'held-label', { name: 'Other' }, 'label'],
      ] as const) {
        const headers = { 'Idempotency-Key': key };
        const first = await post(path, body, 'member', headers);
        expect(first.status, `${key} ${JSON.stringify(first.body)}`).toBe(201);
        expect(first.body.id, key).not.toBe(rowId(key, row));

        const again = await post(path, body, 'member', headers);
        expect(again.body.id, key).toBe(first.body.id);
        expect(again.headers['idempotent-replayed'], key).toBe('true');

        const reused = await post(path, { ...body, ...changed }, 'member', headers);
        expect(apiErrorSchema.parse(reused.body).resource_id, key).toBe(first.body.id);
      }
    });

    it('is 409 when the person’s own earlier row holds the id and its stored result is gone', async () => {
      const issue = await create({ title: 'Expired results' });
      const headers = { 'Idempotency-Key': 'expired-results-1' };
      const send = () => post(`/api/issues/${issue.id}/comments`, { body: 'once' }, 'member', headers);
      expect((await send()).status).toBe(201);
      await database.db.delete(clientMutationResult).where(eq(clientMutationResult.userId, member));

      const late = await send();

      expect(late.status).toBe(409);
      expect(apiErrorSchema.parse(late.body)).toMatchObject({ code: 'conflict', message: 'This id is already in use' });
      expect((await get(`/api/issues/${issue.id}/comments`)).body.items).toHaveLength(1);
    });

    it('is 409 for a label create sent again after its stored result is gone, also once renamed', async () => {
      const headers = { 'Idempotency-Key': 'expired-results-label' };
      const send = () => post(`${base()}/labels`, { name: 'Kept once', color: 'red' }, 'member', headers);
      const first = await send();
      expect(first.status).toBe(201);
      await database.db.delete(clientMutationResult).where(eq(clientMutationResult.userId, member));
      const count = async () =>
        (await database.db.select().from(label).where(eq(label.workspaceId, workspaceId))).length;
      const before = await count();

      for (const name of ['Kept once', 'Renamed since']) {
        await database.db.update(label).set({ name }).where(eq(label.id, first.body.id));
        const late = await send();
        expect(late.status, name).toBe(409);
        expect(apiErrorSchema.parse(late.body), name).toMatchObject({
          code: 'conflict',
          message: 'This id is already in use',
        });
      }
      expect(await count()).toBe(before);
    });

    it('names the row under the spare id when its stored result is gone', async () => {
      const key = 'held-and-expired';
      const taken = new RequestIds(member, key).row('issue');
      await createIssue(database.db, { id: taken, projectId, creatorId: other });
      const send = () =>
        post(`${base()}/issues`, { title: 'Mine', project_id: projectId }, 'member', { 'Idempotency-Key': key });
      const first = await send();
      expect(first.status).toBe(201);
      await database.db.delete(clientMutationResult).where(eq(clientMutationResult.userId, member));

      const late = await send();
      const again = await send();

      for (const answer of [late, again]) {
        expect(answer.status).toBe(409);
        expect(apiErrorSchema.parse(answer.body)).toMatchObject({ code: 'conflict', resource_id: first.body.id });
      }
      expect(again.headers['idempotent-replayed']).toBe('true');
    });

    it('does not name a row under the spare id that is in another workspace', async () => {
      const db = database.db;
      const second = await createWorkspace(db, { name: 'Left behind' });
      await createWorkspaceMember(db, { workspaceId: second.id, userId: member });
      const team = await createTeam(db, { workspaceId: second.id });
      await createTeamMember(db, { teamId: team.id, userId: member });
      const elsewhere = await createProject(db, { teamId: team.id, workspaceId: second.id });
      const key = 'held-across-workspaces';
      await createIssue(db, { id: new RequestIds(member, key).row('issue'), projectId, creatorId: other });
      const send = (workspace: string, project: string) =>
        post(`/api/workspaces/${workspace}/issues`, { title: 'Mine', project_id: project }, 'member', {
          'Idempotency-Key': key,
        });
      // The person's browser: their token reaches only the first workspace (#716).
      const first = await http()
        .post(`/api/workspaces/${second.id}/issues`)
        .set(TEST_USER_HEADER, member)
        .set('Idempotency-Key', key)
        .send({ title: 'Mine', project_id: elsewhere.id });
      expect(first.status).toBe(201);
      await db.delete(clientMutationResult).where(eq(clientMutationResult.userId, member));

      const late = await send(workspaceId, projectId);

      expect(late.status).toBe(409);
      expect(apiErrorSchema.parse(late.body).resource_id).toBeUndefined();
    });

    it('leaves the key free when a request failed and nothing was stored', async () => {
      const issue = await create({ title: 'Failed first' });
      const headers = { 'Idempotency-Key': 'failed-first-1' };
      const send = (body: string) => post(`/api/issues/${issue.id}/comments`, { body }, 'member', headers);
      vi.spyOn(mutationHandlers, 'comment.create').mockRejectedValueOnce(new Error('connection lost'));
      expect((await send('first text')).status).toBe(500);
      // Nothing was written, so the same key may carry another text.
      expect((await send('second text')).status).toBe(201);
      expect((await send('first text')).status).toBe(422);
      expect((await get(`/api/issues/${issue.id}/comments`)).body.items).toHaveLength(1);
    });

    it('says how far a PATCH got when it failed outside the rules', async () => {
      const issue = await create({ title: 'Half way' });
      const headers = { 'Idempotency-Key': 'half-way-1' };
      const body = { title: 'Changed', priority: 'low' };
      const pushes = app.get(PushService);
      const push = pushes.push.bind(pushes);
      // The second field fails before its transaction, as a lost connection would.
      const spy = vi.spyOn(pushes, 'push').mockImplementationOnce(push).mockRejectedValueOnce(new Error('lost'));
      const half = await patch(`/api/issues/${issue.id}`, body, 'member', headers);
      spy.mockRestore();
      expect(half.status).toBe(500);
      expect(apiErrorSchema.parse(half.body)).toMatchObject({ applied_fields: ['title'], failed_field: 'priority' });
      // The read of the answer fails: every field is changed, none is said to have failed.
      const read = vi.spyOn(app.get(IssueReader), 'issueNow').mockRejectedValueOnce(new Error('lost'));
      const unread = await patch(`/api/issues/${issue.id}`, body, 'member', headers);
      read.mockRestore();
      expect(unread.status).toBe(500);
      expect(unread.body.applied_fields).toEqual(['title', 'priority']);
      expect(unread.body.failed_field).toBeUndefined();
      expect((await patch(`/api/issues/${issue.id}`, body, 'member', headers)).status).toBe(200);
    });

    it('lets one of two different requests racing on one key write', async () => {
      const issue = await create({ title: 'Raced' });
      const headers = { 'Idempotency-Key': 'race-1' };
      const [one, two] = await Promise.all([
        post(`/api/issues/${issue.id}/comments`, { body: 'one' }, 'member', headers),
        patch(`/api/issues/${issue.id}`, { status: 'done' }, 'member', headers),
      ]);
      expect([one.status, two.status].filter((status) => status === 422)).toHaveLength(1);
    });

    it('is 400 for a key that is empty, too long or not printable, and a write without a key is a new write', async () => {
      for (const key of ['', 'a'.repeat(129), 'has space', 'tab\there']) {
        const response = await post(`${base()}/issues`, { title: 'x', project_id: projectId }, 'member', {
          'Idempotency-Key': key,
        });
        expect(response.status, JSON.stringify(key)).toBe(400);
      }
      const one = await post(`${base()}/issues`, { title: 'Twice', project_id: projectId });
      const two = await post(`${base()}/issues`, { title: 'Twice', project_id: projectId });
      expect(two.body.id).not.toBe(one.body.id);
    });

    it('stores the results as one client of the person, which the sync push never mixes with its own', async () => {
      const rows = await database.db
        .select()
        .from(clientMutationResult)
        .where(and(eq(clientMutationResult.userId, member), gt(clientMutationResult.createdAt, new Date(0))));
      expect(new Set(rows.map((row) => row.clientId)).size).toBe(1);
      const [row] = await database.db.select({ total: count() }).from(clientMutationResult);
      expect(row?.total).toBeGreaterThan(0);
    });
  });

  describe('a write through the API and the same write through the web app', () => {
    // The web app writes through `POST /api/sync/push`; the API runs the same mutations through the same service. Two
    // issues made alike are changed alike, once from each side, and everything the writes leave must be the same: the
    // change log (what the pull sends to every client), the Activity and the "new" marker.
    const scope = (row: {
      entity: string;
      op: string;
      projectId: string | null;
      refProjectId: string | null;
      teamId: string | null;
      userId: string | null;
    }) => [row.entity, row.op, row.projectId, row.refProjectId, row.teamId, row.userId].join('|');

    async function trace(run: () => Promise<void>) {
      const before = await maxSeq();
      await run();
      return database.db
        .select()
        .from(change)
        .where(and(eq(change.workspaceId, workspaceId), gt(change.seq, before)))
        .orderBy(asc(change.seq));
    }

    async function leftBy(issueId: string) {
      const events = await database.db
        .select()
        .from(activityEvent)
        .where(eq(activityEvent.issueId, issueId))
        .orderBy(asc(activityEvent.createdAt), asc(activityEvent.id));
      const markers = await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, issueId));
      const notes = await database.db
        .select()
        .from(notification)
        .where(eq(notification.issueId, issueId))
        .orderBy(asc(notification.createdAt), asc(notification.id));
      return {
        // Who is told what (#434), without ids and times: the same in both, in the order they were made.
        notifications: notes.map((note) => ({
          to: note.userId,
          type: note.type,
          by: note.actorId,
          data: note.data,
          comment: note.commentId !== null,
          unread: note.readAt === null,
        })),
        activity: events.map((event) => ({
          kind: event.kind,
          actor: event.actorId,
          data: event.data,
          comment: event.commentId !== null,
        })),
        markers: markers.map((marker) => ({ user: marker.userId, seen: marker.assignmentSeenAt !== null })),
      };
    }

    it('leave the same change rows, Activity entries and assignment markers', async () => {
      const viaApi = await create({ title: 'Parity issue' });
      const viaWeb = await create({ title: 'Parity issue' });
      const changes = (issueId: string, comment: string) => [
        { name: 'issue.set_title', args: { issue_id: issueId, title: 'Parity changed' } },
        { name: 'issue.set_description', args: { issue_id: issueId, description: 'Same words', base_version: 0 } },
        { name: 'issue.set_status', args: { issue_id: issueId, status: 'in_progress' } },
        { name: 'issue.set_priority', args: { issue_id: issueId, priority: 'urgent' } },
        { name: 'issue.set_assignee', args: { issue_id: issueId, assignee_id: other } },
        { name: 'issue.set_due_date', args: { issue_id: issueId, due_date: '2033-03-03' } },
        { name: 'issue.add_label', args: { issue_id: issueId, label_id: labelId } },
        { name: 'comment.create', args: { id: comment, issue_id: issueId, body: 'Same comment' } },
        { name: 'issue.set_status', args: { issue_id: issueId, status: 'done' } },
        { name: 'issue.remove_label', args: { issue_id: issueId, label_id: labelId } },
        { name: 'issue.set_assignee', args: { issue_id: issueId, assignee_id: null } },
      ];
      const api = await trace(async () => {
        const send = async (response: request.Test) => expect((await response).status).toBeLessThan(300);
        await send(
          patch(`/api/issues/${viaApi.id}`, {
            title: 'Parity changed',
            description: 'Same words',
            description_version: 0,
            status: 'in_progress',
            priority: 'urgent',
            assignee_id: other,
            due_date: '2033-03-03',
          }),
        );
        await send(post(`/api/issues/${viaApi.id}/labels`, { label_id: labelId }));
        await send(post(`/api/issues/${viaApi.id}/comments`, { body: 'Same comment' }));
        await send(patch(`/api/issues/${viaApi.id}`, { status: 'done' }));
        await send(http().delete(`/api/issues/${viaApi.id}/labels/${labelId}`).set(bearer('member')));
        await send(patch(`/api/issues/${viaApi.id}`, { assignee_id: null }));
      });
      const web = await trace(async () => {
        const response = await as(app, member).post('/api/sync/push', {
          protocol_version: 1,
          workspace_id: workspaceId,
          client_id: uuid7(),
          mutations: changes(viaWeb.id, uuid7()).map(({ name, args }) => ({ mutation_id: uuid7(), name, args })),
        });
        for (const result of response.body.results) expect(result.status, JSON.stringify(result)).toBe('applied');
      });
      expect(api.map(scope)).toEqual(web.map(scope));
      expect(api.length).toBeGreaterThan(10);
      const [fromApi, fromWeb] = [await leftBy(viaApi.id), await leftBy(viaWeb.id)];
      expect(fromApi).toEqual(fromWeb);
      expect(fromApi.activity.map((entry) => entry.kind)).toContain('comment_created');
      // The notifications are the same too, one of each type for the new assignee (the person who wrote is never told).
      expect(fromApi.notifications.map((note) => [note.to, note.type, note.by])).toEqual([
        [other, 'assigned', member],
        [other, 'commented', member],
        [other, 'status_changed', member],
      ]);
      expect(fromApi.notifications[2]?.data).toEqual({
        from: 'in_progress',
        to: 'done',
        from_id: expect.any(String),
        to_id: expect.any(String),
      });
      expect(api.filter((row) => row.entity === 'notification').map(scope)).toHaveLength(3);
    });

    it('leave the same change rows and Activity when two issues are related and the relation is removed', async () => {
      // One issue in the project and one in the team's Triage project, so the change carries a reference project.
      const apiIssues = [
        await create({ title: 'Parity A' }),
        await create({ title: 'Parity B', project_id: triageId }),
      ];
      const webIssues = [
        await create({ title: 'Parity A' }),
        await create({ title: 'Parity B', project_id: triageId }),
      ];
      const [apiA, apiB] = apiIssues as [Issue, Issue];
      const [webA, webB] = webIssues as [Issue, Issue];
      const api = await trace(async () => {
        const added = await post(`/api/issues/${apiA.id}/relations`, { type: 'blocked_by', related_issue: apiB.id });
        expect(added.status).toBe(200);
        const id = (added.body.relations[0] as IssueRelationEntry).id;
        expect((await http().delete(`/api/issues/${apiA.id}/relations/${id}`).set(bearer('member'))).status).toBe(200);
      });
      const web = await trace(async () => {
        // "A blocked by B" is "B blocks A": the API turns the side around, the web app sends the stored direction.
        const response = await as(app, member).post('/api/sync/push', {
          protocol_version: 1,
          workspace_id: workspaceId,
          client_id: uuid7(),
          mutations: ['issue_relation.add', 'issue_relation.remove'].map((name) => ({
            mutation_id: uuid7(),
            name,
            args: { issue_id: webB.id, related_issue_id: webA.id, type: 'blocks' },
          })),
        });
        for (const result of response.body.results) expect(result.status, JSON.stringify(result)).toBe('applied');
      });
      expect(api.map(scope)).toEqual(web.map(scope));
      expect(api.some((row) => row.entity === 'issue_relation' && row.op === 'upsert')).toBe(true);
      expect(api.some((row) => row.entity === 'issue_relation' && row.op === 'delete')).toBe(true);
      expect(api.some((row) => row.entity === 'issue_relation' && row.refProjectId !== null)).toBe(true);
      expect(await leftBy(apiA.id)).toEqual(await leftBy(webA.id));
      expect(await leftBy(apiB.id)).toEqual(await leftBy(webB.id));
      expect((await leftBy(apiA.id)).activity.map((entry) => entry.kind)).toEqual(
        expect.arrayContaining(['relation_added', 'relation_removed']),
      );
    });

    it('leave the same rows when an issue is created, with an assignee who gets the marker', async () => {
      let viaApiId = '';
      const api = await trace(async () => {
        const response = await post(`${base()}/issues`, {
          title: 'Parity new',
          project_id: projectId,
          assignee_id: other,
          label_ids: [labelId],
          priority: 'high',
        });
        viaApiId = response.body.id;
      });
      const webId = uuid7();
      const web = await trace(async () => {
        const response = await as(app, member).post('/api/sync/push', {
          protocol_version: 1,
          workspace_id: workspaceId,
          client_id: uuid7(),
          mutations: [
            {
              mutation_id: uuid7(),
              name: 'issue.create',
              args: {
                id: webId,
                project_id: projectId,
                title: 'Parity new',
                assignee_id: other,
                label_ids: [labelId],
                priority: 'high',
              },
            },
          ],
        });
        expect(response.body.results[0].status).toBe('applied');
      });
      expect(api.map(scope)).toEqual(web.map(scope));
      expect(await leftBy(viaApiId)).toEqual(await leftBy(webId));
      expect((await leftBy(viaApiId)).markers).toEqual([{ user: other, seen: false }]);
      expect((await leftBy(viaApiId)).notifications.map((note) => [note.to, note.type, note.by])).toEqual([
        [other, 'assigned', member],
      ]);
    });

    it('leave the same change rows and Activity when issue.set_cycle sets, moves and clears the cycle', async () => {
      const viaApi = await create({ title: 'Parity cycle' });
      const viaWeb = await create({ title: 'Parity cycle' });
      const trail = (issueId: string) => [
        { name: 'issue.set_cycle', args: { issue_id: issueId, cycle_id: cycles.current } },
        { name: 'issue.set_cycle', args: { issue_id: issueId, cycle_id: cycles.next } },
        { name: 'issue.set_cycle', args: { issue_id: issueId, cycle_id: null } },
      ];
      const api = await trace(async () => {
        for (const cycle_id of [cycles.current, cycles.next, null]) {
          expect((await patch(`/api/issues/${viaApi.id}`, { cycle_id })).status).toBe(200);
        }
      });
      const web = await trace(async () => {
        const response = await as(app, member).post('/api/sync/push', {
          protocol_version: 1,
          workspace_id: workspaceId,
          client_id: uuid7(),
          mutations: trail(viaWeb.id).map(({ name, args }) => ({ mutation_id: uuid7(), name, args })),
        });
        for (const result of response.body.results) expect(result.status, JSON.stringify(result)).toBe('applied');
      });
      expect(api.map(scope)).toEqual(web.map(scope));
      expect(api.length).toBeGreaterThanOrEqual(3);
      const [fromApi, fromWeb] = [await leftBy(viaApi.id), await leftBy(viaWeb.id)];
      expect(fromApi).toEqual(fromWeb);
      expect(fromApi.activity.map((entry) => entry.kind)).toEqual([
        'issue_created',
        'cycle_changed',
        'cycle_changed',
        'cycle_changed',
      ]);
    });

    it('leave the same rows when an issue is created in a cycle', async () => {
      let viaApiId = '';
      const api = await trace(async () => {
        const response = await post(`${base()}/issues`, {
          title: 'Parity cycle new',
          project_id: projectId,
          cycle_id: cycles.current,
        });
        viaApiId = response.body.id;
      });
      const webId = uuid7();
      const web = await trace(async () => {
        const response = await as(app, member).post('/api/sync/push', {
          protocol_version: 1,
          workspace_id: workspaceId,
          client_id: uuid7(),
          mutations: [
            {
              mutation_id: uuid7(),
              name: 'issue.create',
              args: { id: webId, project_id: projectId, title: 'Parity cycle new', cycle_id: cycles.current },
            },
          ],
        });
        expect(response.body.results[0].status).toBe('applied');
      });
      expect(api.map(scope)).toEqual(web.map(scope));
      expect(await leftBy(viaApiId)).toEqual(await leftBy(webId));
    });
  });

  describe('limits', () => {
    it('refuses a read token on every write with 403, and a token that is not valid with 401', async () => {
      const before = await maxSeq();
      const issue = await create({ title: 'Read only' });
      const afterCreate = await maxSeq();
      expect(afterCreate).toBeGreaterThan(before);
      const read = { Authorization: `Bearer ${tokens['member:read']}` };
      for (const call of [
        http().post(`${base()}/issues`).set(read).send({ title: 'x', project_id: projectId }),
        http().patch(`/api/issues/${issue.id}`).set(read).send({ status: 'done' }),
        http().post(`/api/issues/${issue.id}/labels`).set(read).send({ label_id: labelId }),
        http().delete(`/api/issues/${issue.id}/labels/${labelId}`).set(read),
        http().post(`/api/issues/${issue.id}/comments`).set(read).send({ body: 'x' }),
        http().post(`/api/issues/${issue.id}/relations`).set(read).send({ type: 'related', related_issue: issue.id }),
        http().delete(`/api/issues/${issue.id}/relations/${MISSING_ID}`).set(read),
      ]) {
        const response = await call;
        expect(response.status).toBe(403);
        expect(response.body.message).toBe('This API token can only read');
      }
      expect(await maxSeq()).toBe(afterCreate);
      expect((await http().get(`${base()}/issues`).set({ Authorization: 'Bearer tq_pat_nope' })).status).toBe(401);
      expect((await get(`${base()}/issues`)).status).toBe(200);
    });

    it('limits the writes of one token to 60 a minute, with Retry-After, and leaves another token and every read alone', async () => {
      await database.db.delete(rateLimitCounter);
      const issue = await create({ title: 'Busy' }, 'other');
      await carryCounts(database.db, API_WRITE_LIMIT);
      const used = 1;
      let limited = 0;
      for (let attempt = used; attempt < 70; attempt++) {
        const response = await post(`/api/issues/${issue.id}/comments`, { body: `c${attempt}` }, 'other');
        if (response.status === 429) {
          limited++;
          expect(response.headers['retry-after']).toBeDefined();
          expect(apiErrorSchema.parse(response.body).code).toBe('rate_limited');
        } else {
          expect(response.status).toBe(201);
        }
        await carryCounts(database.db, API_WRITE_LIMIT);
      }
      expect(limited).toBe(70 - 60);
      expect((await get(`${base()}/issues`, 'other')).status).toBe(200);
      expect((await post(`/api/issues/${issue.id}/comments`, { body: 'other token' }, 'member')).status).toBe(201);
    });
  });
});

const MISSING_ID = '0193f500-0000-7000-8000-00000000dead';
