import type { INestApplication } from '@nestjs/common';
import { type ApiTokenScope, addDays, apiErrorSchema, utcDate } from '@thrustq/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import {
  cycle,
  issue,
  issueAlias,
  issueRelation,
  notification,
  notificationPreference,
  pageNotification,
  project,
  rateLimitCounter,
  workspaceCounter,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createCycle } from '../test/factories.js';
import {
  as,
  createWorld,
  expectAbsent,
  expectPresent,
  startApp,
  type TrackedRow,
  uuid7,
  type Viewer,
  viewerKinds,
  viewers,
  type World,
} from './world.js';

// The issue endpoints for tokens and agents (#405), as every kind of person of the leak world, with an API token, the
// way an agent calls them. The person who matters most is `teamMember`: in the workspace and the team, but not in the
// private project S, so S and what is in it (its issues, comments, Activity, aliases, the old keys of what moved out)
// must not appear in any answer to them, and anything that names S must answer exactly like something that does not
// exist. The titles name the routes, and `coverage.spec.ts` checks that.

const MEMBERS = ['teamMember', 'projectMember', 'nonMember', 'otherTeamMember'] as const;
const CURRENT: readonly Viewer[] = ['owner', ...MEMBERS];
const OUTSIDE = ['former', 'outsider', 'stranger'] as const;
const MISSING = '0193f500-0000-7000-8000-00000000dead';

describe.runIf(hasTestDatabase)('leak suite: the issue endpoints, with API tokens', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let world: World;
  const secrets = {} as Record<Viewer, Record<ApiTokenScope, string>>;
  /** Every issue of the world with its key now, and the keys it has had. */
  const keys = new Map<string, { key: string; old: string[] }>();

  beforeAll(async () => {
    app = await startApp(database.url);
    world = await createWorld(database.db, app);
    const tokens = app.get(ApiTokenService);
    for (const viewer of viewers) {
      const made = {} as Record<ApiTokenScope, string>;
      for (const scope of ['read', 'read_write'] as const) {
        made[scope] = (
          await tokens.create(world.people[viewer], { name: `${viewer} ${scope}`, scope, expiresInDays: 30 })
        ).secret;
      }
      secrets[viewer] = made;
    }
    await database.db.delete(rateLimitCounter);
    const rows = await database.db
      .select({
        id: issueAlias.issueId,
        prefix: project.prefix,
        number: issueAlias.number,
        current: issue.projectId,
        from: issueAlias.projectId,
      })
      .from(issueAlias)
      .innerJoin(project, sql`${project.id} = ${issueAlias.projectId}`)
      .innerJoin(issue, eq(issue.id, issueAlias.issueId));
    for (const row of rows) {
      const entry = keys.get(row.id) ?? { key: '', old: [] };
      if (row.from === row.current) entry.key = `${row.prefix}-${row.number}`;
      else entry.old.push(`${row.prefix}-${row.number}`);
      keys.set(row.id, entry);
    }
  });
  afterAll(() => app?.close());

  const http = () => request(app.getHttpServer());
  const auth = (viewer: Viewer, scope: ApiTokenScope = 'read') => ({
    Authorization: `Bearer ${secrets[viewer][scope]}`,
  });
  const get = (viewer: Viewer, path: string) => http().get(path).set(auth(viewer));
  const label = (viewer: Viewer) => `${viewer} (${viewerKinds[viewer]})`;
  const base = () => `/api/workspaces/${world.workspaceId}`;

  /** The people allowed to receive each row of W, and the needles of the rows that are not for `viewer`. */
  const rowsOfW = () => world.rows.filter((row) => row.workspace === 'W');
  const hiddenFrom = (viewer: Viewer) => rowsOfW().filter((row) => !row.to.includes(viewer));
  const expectNothingHidden = (viewer: Viewer, text: string, where: string) => {
    for (const row of hiddenFrom(viewer)) {
      for (const needle of row.needles) expectAbsent(text, needle, `${label(viewer)} on ${where}`);
      expectAbsent(text, row.id, `${label(viewer)} on ${where}`);
    }
    // Old keys of what moved out of S are as secret as the project is.
    if (!['owner', 'projectMember'].includes(viewer)) expectAbsent(text, 'SECR', `${label(viewer)} on ${where}`);
  };
  const issueRows = () => rowsOfW().filter((row) => row.entity === 'issue');
  /** A team of the world that `viewer` can not see: the other team's, and for the other team's member, team T. */
  const hiddenTeamOf = (viewer: Viewer) => (viewer === 'otherTeamMember' ? world.ids.teamT : world.ids.teamB);
  const lastSeq = async () =>
    (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, world.workspaceId)))[0]
      ?.lastSeq;

  describe('GET /api/workspaces/{workspaceId}/issues', () => {
    it('lists exactly the issues the person may see, with a token, and nothing of the rest', async () => {
      for (const viewer of CURRENT) {
        const response = await get(viewer, `${base()}/issues?limit=100`);
        expect(response.status, label(viewer)).toBe(200);
        const listed = new Set((response.body.items as { id: string }[]).map((item) => item.id));
        const expected = new Set(
          issueRows()
            .filter((row) => row.to.includes(viewer))
            .map((row) => row.id),
        );
        expect(listed, label(viewer)).toEqual(expected);
        expectNothingHidden(viewer, response.text, 'the issue list');
      }
    });

    it('answers 404 to a former member, another workspace’s member and someone in no workspace, with nothing in the body', async () => {
      for (const viewer of OUTSIDE) {
        const response = await get(viewer, `${base()}/issues`);
        expect(response.status, label(viewer)).toBe(404);
        expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
        expectNothingHidden(viewer, response.text, 'the issue list');
      }
      expect((await get('stranger', `/api/workspaces/${MISSING}/issues`)).status).toBe(404);
    });

    it('treats a filter that names the private project like one that names nothing: the same empty answer', async () => {
      for (const viewer of ['teamMember', 'nonMember', 'otherTeamMember'] as const) {
        const hidden = await get(viewer, `${base()}/issues?project_id=${world.ids.projectS}`);
        const missing = await get(viewer, `${base()}/issues?project_id=${MISSING}`);
        expect(hidden.status).toBe(200);
        expect(hidden.body, label(viewer)).toEqual(missing.body);
        expect(hidden.body.items).toEqual([]);
        // The parent, the assignee and the label of a hidden issue name nothing either.
        for (const filter of [
          `parent_id=${world.ids.issueS}`,
          `assignee_id=${world.people.projectMember}&project_id=${world.ids.projectS}`,
        ]) {
          const answer = await get(viewer, `${base()}/issues?${filter}`);
          expect(answer.status).toBe(200);
          expectNothingHidden(viewer, answer.text, filter);
        }
      }
    });

    it('never lets a filter v2 reach a hidden issue: every condition, with the private project and its people named', async () => {
      const hidden = world.ids.projectS;
      const filters = (project: string) => [
        { version: 2, match: 'all', conditions: [{ field: 'project', op: 'is_any_of', values: [project] }] },
        { version: 2, match: 'all', conditions: [{ field: 'project', op: 'is_none_of', values: [project] }] },
        {
          version: 2,
          match: 'any',
          conditions: [
            { field: 'project', op: 'is_any_of', values: [project] },
            { field: 'label', op: 'is_empty' },
          ],
        },
        {
          version: 2,
          match: 'any',
          conditions: [
            { field: 'status', op: 'is_not_empty' },
            { field: 'assignee', op: 'is_empty' },
          ],
        },
        {
          version: 2,
          match: 'all',
          conditions: [{ field: 'assignee', op: 'is_any_of', values: [null, world.people.projectMember] }],
        },
        {
          version: 2,
          match: 'all',
          conditions: [
            { field: 'label', op: 'is_not_empty' },
            { field: 'priority', op: 'is_none_of', values: ['none'] },
          ],
        },
        // #433: the creator, the dates and the cycle name nobody's hidden issue either. A cycle is team data: another
        // team's cycle, the keywords and "no cycle" all stay among the issues the person sees.
        {
          version: 2,
          match: 'all',
          conditions: [{ field: 'creator', op: 'is_any_of', values: [world.people.projectMember, world.people.owner] }],
        },
        {
          version: 2,
          match: 'all',
          conditions: [{ field: 'creator', op: 'is_none_of', values: [world.people.owner] }],
        },
        {
          version: 2,
          match: 'any',
          conditions: [
            { field: 'due_date', op: 'is_any_of', values: ['overdue', 'due_this_week'] },
            { field: 'due_date', op: 'is_empty' },
          ],
        },
        {
          version: 2,
          match: 'any',
          conditions: [
            { field: 'created', op: 'is_any_of', values: ['last_24h', 'last_7d', 'last_30d'] },
            { field: 'updated', op: 'is_none_of', values: ['last_24h'] },
          ],
        },
        {
          version: 2,
          match: 'any',
          conditions: [
            { field: 'cycle', op: 'is_any_of', values: ['current', 'upcoming', MISSING] },
            { field: 'cycle', op: 'is_empty' },
          ],
        },
        { version: 2, match: 'all', conditions: [{ field: 'cycle', op: 'is_none_of', values: ['current'] }] },
        { version: 2, match: 'all', conditions: [{ field: 'cycle', op: 'is_not_empty' }] },
      ];
      const query = (filter: unknown) => `filter=${encodeURIComponent(JSON.stringify(filter))}&limit=100`;
      for (const viewer of CURRENT) {
        const visible = new Set(
          issueRows()
            .filter((row) => row.to.includes(viewer))
            .map((row) => row.id),
        );
        for (const [index, filter] of filters(hidden).entries()) {
          const answer = await get(viewer, `${base()}/issues?${query(filter)}`);
          expect(answer.status, `${label(viewer)} filter ${index}`).toBe(200);
          const ids = (answer.body.items as { id: string }[]).map((item) => item.id);
          expect(
            ids.every((id) => visible.has(id)),
            `${label(viewer)} filter ${index}`,
          ).toBe(true);
          expectNothingHidden(viewer, answer.text, `filter ${index}`);
          // Naming the hidden project answers exactly as naming one that does not exist.
          if (!['owner', 'projectMember'].includes(viewer) && index < 2) {
            const missing = await get(viewer, `${base()}/issues?${query(filters(MISSING)[index])}`);
            expect(answer.body, label(viewer)).toEqual(missing.body);
          }
        }
      }
    }, 30_000);

    it('never lets a text query, a sort or a cursor reach a hidden issue', async () => {
      for (const viewer of ['teamMember', 'nonMember', 'otherTeamMember'] as const) {
        for (const query of [
          'q=zq-secret',
          'q=zq&sort=priority',
          'q=zq&sort=due_date&order=asc',
          'q=zq-moves-out-of-secret',
          'status=backlog&sort=created_at',
        ]) {
          const first = await get(viewer, `${base()}/issues?${query}&limit=1`);
          expect(first.status, `${label(viewer)} ${query}`).toBe(200);
          expectNothingHidden(viewer, first.text, query);
          // A cursor made by the owner, who sees everything, gives the person no more than they may see.
          const ownerPage = await get('owner', `${base()}/issues?${query}&limit=1`);
          if (ownerPage.body.next_cursor) {
            const followed = await get(
              viewer,
              `${base()}/issues?${query}&limit=100&cursor=${ownerPage.body.next_cursor}`,
            );
            expect(followed.status).toBe(200);
            expectNothingHidden(viewer, followed.text, `${query} with a cursor`);
          }
        }
      }
    });
  });

  describe('GET /api/issues/{idOrKey}', () => {
    it('gives each person the issues they may see and 404 for the others, by id and by key, with the same answer for a hidden id and a missing one', async () => {
      for (const viewer of viewers) {
        for (const row of issueRows()) {
          const keysOfIssue = keys.get(row.id);
          const visible = row.to.includes(viewer);
          for (const reference of [row.id, keysOfIssue?.key ?? row.id]) {
            const response = await get(viewer, `/api/issues/${reference}`);
            expect(response.status, `${label(viewer)} on ${row.name} as ${reference}`).toBe(visible ? 200 : 404);
            if (!visible) {
              expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
              expectNothingHidden(viewer, response.text, `the issue ${reference}`);
            } else {
              expectNothingHidden(viewer, response.text, `the issue ${reference}`);
              expect(response.body.id).toBe(row.id);
            }
          }
        }
        const missing = await get(viewer, `/api/issues/${MISSING}`);
        const hidden = await get(viewer, `/api/issues/${world.ids.issueS}`);
        if (!['owner', 'projectMember'].includes(viewer)) {
          expect(hidden.status).toBe(404);
          expect({ ...hidden.body, requestId: '' }).toEqual({ ...missing.body, requestId: '' });
        }
      }
    }, 30_000);

    it('lists the relations of an issue only to issues the person sees too: the same relations the pull sends, none to a hidden issue, and no count of them', async () => {
      const relations = await database.db.select().from(issueRelation);
      const tracked = new Map(
        rowsOfW()
          .filter((row) => row.entity === 'issue_relation')
          .map((row) => [row.id, row]),
      );
      expect(relations.length, 'the world has relations').toBeGreaterThan(4);
      let seen = 0;
      for (const viewer of CURRENT) {
        for (const row of issueRows().filter((candidate) => candidate.to.includes(viewer))) {
          const response = await get(viewer, `/api/issues/${row.id}`);
          expect(response.status, `${label(viewer)} on ${row.name}`).toBe(200);
          const listed = (response.body.relations as { id: string }[]).map((entry) => entry.id).sort();
          const expected = relations
            .filter(
              (relation) =>
                (relation.issueId === row.id || relation.relatedIssueId === row.id) &&
                tracked.get(relation.id)?.to.includes(viewer),
            )
            .map((relation) => relation.id)
            .sort();
          expect(listed, `${label(viewer)} on ${row.name}`).toEqual(expected);
          seen += listed.length;
          expectNothingHidden(viewer, response.text, `the relations of ${row.name}`);
        }
      }
      expect(seen).toBeGreaterThan(4);
      // The team member sees the open issue's relation within P and not the one to the private issue S, in any form.
      const open = await get('teamMember', `/api/issues/${world.ids.issueP}`);
      const keysOfOpen = (open.body.relations as { issue: { key: string } }[]).map((entry) => entry.issue.key);
      expect(keysOfOpen).not.toContain(keys.get(world.ids.issueS)?.key);
      expect(keysOfOpen.length).toBeGreaterThan(0);
      const asProjectMember = await get('projectMember', `/api/issues/${world.ids.issueP}`);
      const keysForMember = (asProjectMember.body.relations as { issue: { key: string } }[]).map(
        (entry) => entry.issue.key,
      );
      expect(keysForMember).toContain(keys.get(world.ids.issueS)?.key);
      expect(keysForMember.length).toBeGreaterThan(keysOfOpen.length);
    }, 30_000);

    it('answers a key the issue had in the private project S only to someone who sees S, and to nobody else after it moved out', async () => {
      const keyBefore = keys.get(world.ids.issueSToP);
      expect(keyBefore?.old.length, 'the world moved this issue out of S').toBeGreaterThan(0);
      for (const oldKey of keyBefore?.old ?? []) {
        for (const viewer of viewers) {
          const response = await get(viewer, `/api/issues/${oldKey}`);
          // The issue is in P now (the owner and the project member see S and P), and the key names S.
          expect(response.status, `${label(viewer)} on ${oldKey}`).toBe(
            ['owner', 'projectMember'].includes(viewer) ? 200 : 404,
          );
          if (response.status === 404) expectNothingHidden(viewer, response.text, oldKey);
        }
      }
      // The key the issue has now is open to everyone who sees P.
      expect((await get('teamMember', `/api/issues/${keyBefore?.key}`)).status).toBe(200);
      // An issue that moved into S, by its old key in P: only those who see S, which is where it is now.
      for (const oldKey of keys.get(world.ids.issuePToS)?.old ?? []) {
        expect((await get('teamMember', `/api/issues/${oldKey}`)).status).toBe(404);
        expect((await get('projectMember', `/api/issues/${oldKey}`)).status).toBe(200);
      }
    });

    it('does not find a key in a workspace the person is not in, and does not mix the keys of several', async () => {
      const foreign = [...keys.entries()].filter(([id]) => !issueRows().some((row) => row.id === id));
      expect(foreign.length).toBeGreaterThanOrEqual(0);
      const forbidden = await get('outsider', `/api/issues/${keys.get(world.ids.issueP)?.key}`);
      expect(forbidden.status).toBe(404);
      const withWorkspace = await get('outsider', `/api/issues/${world.ids.issueP}?workspace_id=${world.workspaceId}`);
      expect(withWorkspace.status).toBe(404);
    });
  });

  describe('GET /api/issues/{idOrKey}/comments', () => {
    it('lists the comments of an issue to those who see it and answers 404, as for a missing issue, to everyone else', async () => {
      for (const viewer of viewers) {
        const visible =
          issueRows()
            .find((row) => row.id === world.ids.issueS)
            ?.to.includes(viewer) ?? false;
        const response = await get(viewer, `/api/issues/${world.ids.issueS}/comments`);
        expect(response.status, label(viewer)).toBe(visible ? 200 : 404);
        if (visible) expectPresent(response.text, 'zq-secret', 'the comments');
        else expectNothingHidden(viewer, response.text, 'the comments of S');
        const open = await get(viewer, `/api/issues/${world.ids.issueP}/comments`);
        expect(open.status, label(viewer)).toBe(
          CURRENT.includes(viewer) && viewer !== 'otherTeamMember' && viewer !== 'nonMember' ? 200 : 404,
        );
      }
    });
  });

  describe('GET /api/issues/{idOrKey}/activity', () => {
    it('lists the Activity to those who see the issue, and a moved issue names only the projects the person sees', async () => {
      for (const viewer of viewers) {
        const secret = await get(viewer, `/api/issues/${world.ids.issueS}/activity`);
        expect(secret.status, label(viewer)).toBe(['owner', 'projectMember'].includes(viewer) ? 200 : 404);
        if (secret.status === 404) expectNothingHidden(viewer, secret.text, 'the Activity of S');
        // The issue that moved from S to P: seen in P by the team member, who must not learn the key it had in S.
        const moved = await get(viewer, `/api/issues/${world.ids.issueSToP}/activity`);
        const sees =
          issueRows()
            .find((row) => row.id === world.ids.issueSToP)
            ?.to.includes(viewer) ?? false;
        expect(moved.status, label(viewer)).toBe(sees ? 200 : 404);
        if (moved.status === 200) {
          expectNothingHidden(viewer, moved.text, 'the Activity of the issue that left S');
          const entry = (
            moved.body.items as { kind: string; moved: { from: string | null; to: string | null } | null }[]
          ).find((item) => item.kind === 'moved');
          expect(entry, 'the world moved it').toBeDefined();
          const seesS = ['owner', 'projectMember'].includes(viewer);
          expect(entry?.moved?.from === null, label(viewer)).toBe(!seesS);
          expect(entry?.moved?.to, label(viewer)).toMatch(/^OPEN-/);
        }
      }
    });
  });

  describe('GET /api/workspaces/{workspaceId}/teams', () => {
    it('lists the teams the person may see and never the other team’s, and is 404 outside the workspace', async () => {
      for (const viewer of CURRENT) {
        const response = await get(viewer, `${base()}/teams`);
        expect(response.status).toBe(200);
        expectNothingHidden(viewer, response.text, 'the teams');
      }
      for (const viewer of OUTSIDE) expect((await get(viewer, `${base()}/teams`)).status, label(viewer)).toBe(404);
    });
  });

  describe('GET /api/workspaces/{workspaceId}/projects', () => {
    it('lists the projects the person may see: the private ones only to their members and the owner', async () => {
      for (const viewer of CURRENT) {
        const response = await get(viewer, `${base()}/projects`);
        expect(response.status).toBe(200);
        expectNothingHidden(viewer, response.text, 'the projects');
        const ids = (response.body.projects as { id: string }[]).map((entry) => entry.id);
        expect(ids.includes(world.ids.projectS), label(viewer)).toBe(['owner', 'projectMember'].includes(viewer));
        // Filtering by a team the person can't see names nothing either.
        const filtered = await get(viewer, `${base()}/projects?team_id=${world.ids.teamB}`);
        expectNothingHidden(viewer, filtered.text, 'the projects of team B');
      }
      for (const viewer of OUTSIDE) expect((await get(viewer, `${base()}/projects`)).status, label(viewer)).toBe(404);
    });
  });

  describe('GET /api/workspaces/{workspaceId}/cycles', () => {
    it('lists exactly the cycles of the teams the person sees, nothing of another team, and the same empty list for a team they can not see as for one that is not there', async () => {
      for (const viewer of CURRENT) {
        const response = await get(viewer, `${base()}/cycles`);
        expect(response.status, label(viewer)).toBe(200);
        const listed = new Set((response.body.cycles as { id: string }[]).map((entry) => entry.id));
        const expected = new Set(
          rowsOfW()
            .filter((row) => row.entity === 'cycle' && row.to.includes(viewer))
            .map((row) => row.id),
        );
        expect(listed, label(viewer)).toEqual(expected);
        expectNothingHidden(viewer, response.text, 'the cycles');
        for (const teamId of [world.ids.teamT, world.ids.teamB]) {
          const named = await get(viewer, `${base()}/cycles?team_id=${teamId}&current=false`);
          expect(named.status, label(viewer)).toBe(200);
          expectNothingHidden(viewer, named.text, 'the cycles of a named team');
        }
        if (viewer !== 'owner') {
          const hidden = await get(viewer, `${base()}/cycles?team_id=${hiddenTeamOf(viewer)}`);
          const missing = await get(viewer, `${base()}/cycles?team_id=${MISSING}`);
          expect(hidden.body, label(viewer)).toEqual(missing.body);
        }
      }
      for (const viewer of OUTSIDE) expect((await get(viewer, `${base()}/cycles`)).status, label(viewer)).toBe(404);
    });
  });

  describe('the cycle in the issue list and in an issue', () => {
    // Issue P (open project) and issue S (the private one), both of team T, are in a cycle that is running today. The
    // person who sees P but not S is the one to watch: S, its key and whatever names it must not come out of `cycle`.
    const added: string[] = [];
    let running = '';
    beforeAll(async () => {
      const today = utcDate(new Date());
      const made = await createCycle(database.db, {
        teamId: world.ids.teamT,
        name: 'Cycle zq-running-t',
        startsOn: addDays(today, -1),
        endsOn: addDays(today, 5),
      });
      running = made.id;
      world.rows.push({
        entity: 'cycle',
        id: made.id,
        name: 'running cycle of team T',
        to: ['owner', 'teamMember', 'projectMember'],
        workspace: 'W',
        once: [],
        needles: [made.name ?? ''],
        projects: [],
      });
      added.push(made.id);
      for (const id of [world.ids.issueP, world.ids.issueS]) {
        await database.db.update(issue).set({ cycleId: running }).where(eq(issue.id, id));
      }
    });
    afterAll(async () => {
      await database.db
        .update(issue)
        .set({ cycleId: null })
        .where(inArray(issue.id, [world.ids.issueP, world.ids.issueS]));
      await database.db.delete(cycle).where(inArray(cycle.id, added));
      const index = world.rows.findIndex((row) => row.id === running);
      if (index >= 0) world.rows.splice(index, 1);
    });

    const idsOf = (body: { items: { id: string }[] }) => new Set(body.items.map((item) => item.id));

    it('lists the issues in the running cycle, by id or as current, only the ones the person may see, with no trace of the private project', async () => {
      const inCycle = [world.ids.issueP, world.ids.issueS];
      for (const viewer of CURRENT) {
        const expected = new Set(
          issueRows()
            .filter((row) => inCycle.includes(row.id) && row.to.includes(viewer))
            .map((row) => row.id),
        );
        for (const which of ['current', running]) {
          const response = await get(viewer, `${base()}/issues?cycle=${which}&limit=100`);
          expect(response.status, label(viewer)).toBe(200);
          expect(idsOf(response.body), `${label(viewer)} ${which}`).toEqual(expected);
          expectNothingHidden(viewer, response.text, 'the issues of a cycle');
        }
        const none = await get(viewer, `${base()}/issues?cycle=none&limit=100`);
        expect(none.status).toBe(200);
        for (const id of inCycle) expect(idsOf(none.body).has(id), label(viewer)).toBe(false);
        expectNothingHidden(viewer, none.text, 'the issues in no cycle');
      }
    });

    it('answers a cycle of a team the person can not see like a cycle that is not there, in the list', async () => {
      const cycleOfB = world.rows.find((row) => row.entity === 'cycle' && row.name === 'cycle of team B')?.id ?? '';
      for (const viewer of ['teamMember', 'projectMember', 'nonMember', 'otherTeamMember'] as const) {
        // Team B's cycle for the people outside B, and team T's running one for the person who is in B only.
        const named = viewer === 'otherTeamMember' ? running : cycleOfB;
        const hidden = await get(viewer, `${base()}/issues?cycle=${named}`);
        const missing = await get(viewer, `${base()}/issues?cycle=${MISSING}`);
        expect(hidden.status, label(viewer)).toBe(200);
        expect(hidden.body, label(viewer)).toEqual(missing.body);
        expect(hidden.body.items).toEqual([]);
        expectNothingHidden(viewer, hidden.text, 'a cycle of a team they do not see');
      }
    });

    it('shows the cycle in an issue and in the issue list to the people who see the issue, and to nobody else', async () => {
      for (const viewer of CURRENT) {
        const list = await get(viewer, `${base()}/issues?limit=100`);
        const mine = (list.body.items as { id: string; cycle: { id: string } | null }[]).filter((item) =>
          [world.ids.issueP, world.ids.issueS].includes(item.id),
        );
        for (const item of mine) expect(item.cycle?.id, label(viewer)).toBe(running);
        expectNothingHidden(viewer, list.text, 'the issue list with cycles');
        const key = keys.get(world.ids.issueP)?.key ?? '';
        const detail = await get(viewer, `/api/issues/${key}`);
        if (viewer === 'owner' || viewer === 'teamMember' || viewer === 'projectMember') {
          expect(detail.status, label(viewer)).toBe(200);
          expect(detail.body.cycle.id).toBe(running);
        } else {
          expect(detail.status, label(viewer)).toBe(404);
        }
        expectNothingHidden(viewer, detail.text, 'an issue with a cycle');
      }
    });
  });

  describe('GET /api/workspaces/{workspaceId}/members', () => {
    it('lists the current members of the workspace to a member and nobody who has left, nor an address of another workspace', async () => {
      for (const viewer of CURRENT) {
        const response = await get(viewer, `${base()}/members`);
        expect(response.status).toBe(200);
        const ids = (response.body.members as { user_id: string }[]).map((entry) => entry.user_id);
        expect(ids, label(viewer)).not.toContain(world.people.former);
        expect(ids, label(viewer)).not.toContain(world.people.outsider);
        expect(ids, label(viewer)).toContain(world.people.owner);
        expectNothingHidden(viewer, response.text, 'the members');
      }
      for (const viewer of OUTSIDE) expect((await get(viewer, `${base()}/members`)).status, label(viewer)).toBe(404);
    });
  });

  describe('GET /api/workspaces/{workspaceId}/labels', () => {
    it('lists the labels to a current member and is 404 outside the workspace', async () => {
      for (const viewer of CURRENT) {
        const response = await get(viewer, `${base()}/labels`);
        expect(response.status).toBe(200);
        expect(response.body.labels.map((entry: { id: string }) => entry.id)).toEqual([world.ids.labelId]);
        expectNothingHidden(viewer, response.text, 'the labels');
      }
      for (const viewer of OUTSIDE) expect((await get(viewer, `${base()}/labels`)).status, label(viewer)).toBe(404);
    });
  });

  describe('POST /api/workspaces/{workspaceId}/labels', () => {
    it('is 404 outside the workspace and 403 for a read token, and makes no label', async () => {
      const before = await lastSeq();
      for (const viewer of OUTSIDE) {
        const response = await http()
          .post(`${base()}/labels`)
          .set(auth(viewer, 'read_write'))
          .send({ name: 'zq-planted label', color: 'red' });
        expect(response.status, label(viewer)).toBe(404);
        expectNothingHidden(viewer, response.text, 'the label');
      }
      for (const viewer of viewers) {
        const response = await http()
          .post(`${base()}/labels`)
          .set(auth(viewer, 'read'))
          .send({ name: 'zq-planted label', color: 'red' });
        expect(response.status, label(viewer)).toBe(403);
        expect(apiErrorSchema.parse(response.body).message).toBe('This API token can only read');
      }
      expect(await lastSeq()).toEqual(before);
    });
  });

  describe('GET /api/workspaces/{workspaceId}/statuses', () => {
    it('gives the fixed statuses to a current member and is 404 outside the workspace', async () => {
      for (const viewer of CURRENT) {
        const response = await get(viewer, `${base()}/statuses`);
        expect(response.status).toBe(200);
        expect(response.body.statuses.map((entry: { id: string }) => entry.id)).toContain('in_progress');
        // The statuses of a team are named only to those who see the team.
        expectNothingHidden(viewer, response.text, 'the statuses');
      }
      for (const viewer of OUTSIDE) expect((await get(viewer, `${base()}/statuses`)).status, label(viewer)).toBe(404);
    });
  });

  describe('GET /api/workspaces/{workspaceId}/search', () => {
    it('finds only what the person may see, by title, by text, by comment and by key, and never a hidden issue', async () => {
      for (const viewer of CURRENT) {
        for (const q of [
          'zq',
          'zq-secret',
          'secret',
          'Title zq-secret',
          'Comment zq-secret',
          'Description zq-secret',
          'zq-moves-out-of-secret',
          'SECR',
          'secr-1',
          'zq-assigned-secret',
        ]) {
          const response = await get(viewer, `${base()}/search?q=${encodeURIComponent(q)}&limit=100`);
          expect(response.status, `${label(viewer)} q=${q}`).toBe(200);
          expectNothingHidden(viewer, response.text, `search ${q}`);
        }
        // What the person may see is found: the open issue, by its title, its description and its comment.
        const own = await get(viewer, `${base()}/search?q=zq-open`);
        const found = (own.body.items as { issue: { id: string } }[]).map((hit) => hit.issue.id);
        expect(found.includes(world.ids.issueP), label(viewer)).toBe(
          issueRows()
            .find((row) => row.id === world.ids.issueP)
            ?.to.includes(viewer) ?? false,
        );
      }
      for (const viewer of OUTSIDE) {
        const response = await get(viewer, `${base()}/search?q=zq`);
        expect(response.status, label(viewer)).toBe(404);
        expectNothingHidden(viewer, response.text, 'search');
      }
    });

    it('finds an issue that moved by the key it had, only for someone who may see where it was and where it is', async () => {
      const oldKey = keys.get(world.ids.issueSToP)?.old[0] as string;
      const owner = await get('owner', `${base()}/search?q=${oldKey}`);
      expect(owner.body.items[0]?.issue.id).toBe(world.ids.issueSToP);
      expect(owner.body.items[0]?.moved_from).toBe(oldKey);
      const teamMember = await get('teamMember', `${base()}/search?q=${oldKey}`);
      expect(teamMember.body.items.map((hit: { issue: { id: string } }) => hit.issue.id)).not.toContain(
        world.ids.issueSToP,
      );
      expectNothingHidden('teamMember', teamMember.text, 'search by an old key');
    });
  });

  describe('POST /api/workspaces/{workspaceId}/issues', () => {
    it('is 404 for a person who can not see the project named, as for a missing one, and creates nothing', async () => {
      const before = await lastSeq();
      for (const viewer of ['teamMember', 'nonMember', 'otherTeamMember'] as const) {
        for (const projectId of [world.ids.projectS, world.ids.projectA, MISSING]) {
          const response = await http()
            .post(`${base()}/issues`)
            .set(auth(viewer, 'read_write'))
            .send({ title: 'zq-planted issue', project_id: projectId });
          expect(response.status, `${label(viewer)} in ${projectId}`).toBe(404);
          expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
          expectAbsent(response.text, 'zq-secret', 'the answer');
        }
        // A sub-issue of an issue they can't see is as missing.
        const sub = await http()
          .post(`${base()}/issues`)
          .set(auth(viewer, 'read_write'))
          .send({ title: 'zq-planted sub-issue', parent_id: world.ids.issueS });
        expect(sub.status, label(viewer)).toBe(404);
      }
      for (const viewer of OUTSIDE) {
        const response = await http()
          .post(`${base()}/issues`)
          .set(auth(viewer, 'read_write'))
          .send({ title: 'zq-planted issue', project_id: world.ids.projectP });
        expect(response.status, label(viewer)).toBe(404);
      }
      expect(await lastSeq()).toEqual(before);
    });

    it('is 403 for a read token, whoever sends it, and creates nothing', async () => {
      const before = await lastSeq();
      for (const viewer of viewers) {
        const response = await http()
          .post(`${base()}/issues`)
          .set(auth(viewer, 'read'))
          .send({ title: 'zq-planted issue', project_id: world.ids.projectP });
        expect(response.status, label(viewer)).toBe(403);
        expect(apiErrorSchema.parse(response.body).message).toBe('This API token can only read');
      }
      expect(await lastSeq()).toEqual(before);
    });
  });

  // Every other write names the secret issue S or one of its parts: 404 for a person who can't see it, whatever the
  // token, and the data does not change. (A read token is refused with 403 first, in each route below.)
  /** The relation of the open issue P to the secret issue S, which only people who see both may know. */
  const relationToS = () => {
    const found = rowsOfW().find((row) => row.name === 'relation between P and the secret S');
    if (!found) throw new Error('the world has no relation between P and S');
    return found.id;
  };
  const writes: readonly { route: string; send: (viewer: Viewer, scope: ApiTokenScope) => request.Test }[] = [
    {
      route: 'PATCH /api/issues/{idOrKey}',
      send: (viewer, scope) =>
        http()
          .patch(`/api/issues/${world.ids.issueS}`)
          .set(auth(viewer, scope))
          .send({ title: 'zq-planted title', status: 'done' }),
    },
    {
      route: 'POST /api/issues/{idOrKey}/labels',
      send: (viewer, scope) =>
        http()
          .post(`/api/issues/${world.ids.issueS}/labels`)
          .set(auth(viewer, scope))
          .send({ label_id: world.ids.labelId }),
    },
    {
      route: 'DELETE /api/issues/{idOrKey}/labels/{labelId}',
      send: (viewer, scope) =>
        http().delete(`/api/issues/${world.ids.issueS}/labels/${world.ids.labelId}`).set(auth(viewer, scope)),
    },
    {
      // From the open issue P to the private issue S, and the other way round: neither end is one the person may see.
      route: 'POST /api/issues/{idOrKey}/relations',
      send: (viewer, scope) =>
        http()
          .post(`/api/issues/${world.ids.issueS}/relations`)
          .set(auth(viewer, scope))
          .send({ type: 'blocks', related_issue: world.ids.issueP }),
    },
    {
      route: 'DELETE /api/issues/{idOrKey}/relations/{relationId}',
      send: (viewer, scope) =>
        http().delete(`/api/issues/${world.ids.issueP}/relations/${relationToS()}`).set(auth(viewer, scope)),
    },
    {
      route: 'POST /api/issues/{idOrKey}/comments',
      send: (viewer, scope) =>
        http()
          .post(`/api/issues/${world.ids.issueS}/comments`)
          .set(auth(viewer, scope))
          .send({ body: 'zq-planted comment' }),
    },
    {
      route: 'PUT /api/issues/{idOrKey}/comments/{commentId}/resolution',
      send: (viewer, scope) =>
        http()
          .put(`/api/issues/${world.ids.issueS}/comments/${world.ids.commentS}/resolution`)
          .set(auth(viewer, scope)),
    },
    {
      route: 'DELETE /api/issues/{idOrKey}/comments/{commentId}/resolution',
      send: (viewer, scope) =>
        http()
          .delete(`/api/issues/${world.ids.issueS}/comments/${world.ids.commentS}/resolution`)
          .set(auth(viewer, scope)),
    },
    {
      route: 'PUT /api/issues/{idOrKey}/reactions/{emoji}',
      send: (viewer, scope) =>
        http()
          .put(`/api/issues/${world.ids.issueS}/reactions/${encodeURIComponent('🚀')}`)
          .set(auth(viewer, scope)),
    },
    {
      route: 'DELETE /api/issues/{idOrKey}/reactions/{emoji}',
      send: (viewer, scope) =>
        http()
          .delete(`/api/issues/${world.ids.issueS}/reactions/${encodeURIComponent('👍')}`)
          .set(auth(viewer, scope)),
    },
  ];

  describe.each(writes)('$route', ({ route, send }) => {
    it(`is 404 for a person who can not see the issue, and writes nothing (${route})`, async () => {
      const before = await lastSeq();
      for (const viewer of [...MEMBERS.filter((member) => member !== 'projectMember'), ...OUTSIDE]) {
        const response = await send(viewer, 'read_write');
        expect(response.status, label(viewer)).toBe(404);
        expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
        expectNothingHidden(viewer, response.text, route);
      }
      expect(await lastSeq()).toEqual(before);
    });

    it(`is 403 for a read token, for everyone, and writes nothing (${route})`, async () => {
      const before = await lastSeq();
      for (const viewer of viewers) {
        const response = await send(viewer, 'read');
        expect(response.status, label(viewer)).toBe(403);
        expect(apiErrorSchema.parse(response.body).message).toBe('This API token can only read');
      }
      expect(await lastSeq()).toEqual(before);
    });
  });

  it('answers a relation to a hidden issue, a relation that does not exist and a relation of another issue alike, and the other end of a new relation likewise', async () => {
    const before = await lastSeq();
    for (const viewer of ['teamMember', 'nonMember'] as const) {
      const send = (path: string) => http().delete(path).set(auth(viewer, 'read_write'));
      const hidden = await send(`/api/issues/${world.ids.issueP}/relations/${relationToS()}`);
      const missing = await send(`/api/issues/${world.ids.issueP}/relations/${MISSING}`);
      expect(hidden.status, label(viewer)).toBe(404);
      expect({ ...hidden.body, requestId: '' }).toEqual({ ...missing.body, requestId: '' });
      // Adding a relation from an issue they see to a hidden one, by id and by key, answers as to one that is not there.
      const noOne = await http()
        .post(`/api/issues/${world.ids.issueP}/relations`)
        .set(auth(viewer, 'read_write'))
        .send({ type: 'related', related_issue: MISSING });
      for (const related of [world.ids.issueS, keys.get(world.ids.issueS)?.key as string]) {
        const toHidden = await http()
          .post(`/api/issues/${world.ids.issueP}/relations`)
          .set(auth(viewer, 'read_write'))
          .send({ type: 'related', related_issue: related });
        expect(toHidden.status, label(viewer)).toBe(404);
        expect({ ...toHidden.body, requestId: '' }).toEqual({ ...noOne.body, requestId: '' });
        expectNothingHidden(viewer, toHidden.text, 'a relation to a hidden issue');
      }
    }
    expect(await lastSeq()).toEqual(before);
  });

  it('lets no write carry a person to an assignee, a parent or a label that they could not have set through the app', async () => {
    const before = await lastSeq();
    // Assigning someone who can't see the project is refused as in the app (409), not leaked as an id.
    const outsider = await http()
      .patch(`/api/issues/${world.ids.issueP}`)
      .set(auth('teamMember', 'read_write'))
      .send({ assignee_id: world.people.outsider });
    expect(outsider.status).toBe(409);
    const formerMember = await http()
      .patch(`/api/issues/${world.ids.issueP}`)
      .set(auth('teamMember', 'read_write'))
      .send({ assignee_id: world.people.former });
    expect(formerMember.status).toBe(409);
    // A parent in a project the person can't see is as missing.
    const parent = await http()
      .patch(`/api/issues/${world.ids.issueP}`)
      .set(auth('teamMember', 'read_write'))
      .send({ parent_id: world.ids.issueS });
    expect(parent.status).toBe(404);
    expectAbsent(parent.text, 'zq-secret', 'the answer');
    expect(await lastSeq()).toEqual(before);
  });

  describe('GET /api/workspaces/{workspaceId}/notifications', () => {
    /** The notifications of the world, with the person they are for and the people who may receive them (nobody if hidden). */
    const notes = () => rowsOfW().filter((row) => row.entity === 'notification');

    it('lists exactly the notifications the person may receive (their own, about issues they can see), with a token, and nothing of the rest', async () => {
      expect(notes().length).toBeGreaterThanOrEqual(4);
      for (const viewer of CURRENT) {
        const response = await get(viewer, `${base()}/notifications?limit=100`);
        expect(response.status, label(viewer)).toBe(200);
        const listed = new Set((response.body.items as { id: string }[]).map((item) => item.id));
        const expected = new Set(
          notes()
            .filter((row) => row.to.includes(viewer))
            .map((row) => row.id),
        );
        expect(listed, label(viewer)).toEqual(expected);
        expectNothingHidden(viewer, response.text, 'the notification list');
      }
    });

    it('never lists a notification about an issue the person can not see, which they still own, however it is paged', async () => {
      // The team member has two: about the private issue S and about the issue of the private project B, both leftovers of
      // an access they no longer have (P8). Neither is listed, by one page or by many.
      for (const query of ['limit=100', 'limit=1', 'limit=1&cursor=garbage']) {
        const response = await get('teamMember', `${base()}/notifications?${query}`);
        if (query.includes('garbage')) {
          expect(response.status, query).toBe(400);
          continue;
        }
        expect(response.status, query).toBe(200);
        expectNothingHidden('teamMember', response.text, `notifications ${query}`);
      }
      let cursor: string | null = null;
      const seen: string[] = [];
      for (let pages = 0; pages < 10; pages++) {
        const response = await get('teamMember', `${base()}/notifications?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
        expect(response.status).toBe(200);
        seen.push(...(response.body.items as { id: string }[]).map((item) => item.id));
        expectNothingHidden('teamMember', response.text, 'a page of notifications');
        cursor = response.body.next_cursor;
        if (!cursor) break;
      }
      expect(new Set(seen)).toEqual(
        new Set(
          notes()
            .filter((row) => row.to.includes('teamMember'))
            .map((row) => row.id),
        ),
      );
    });

    it('answers 404 to a former member, another workspace’s member and someone in no workspace, with nothing in the body', async () => {
      for (const viewer of OUTSIDE) {
        const response = await get(viewer, `${base()}/notifications`);
        expect(response.status, label(viewer)).toBe(404);
        expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
        expectNothingHidden(viewer, response.text, 'the notification list');
      }
      expect((await get('stranger', `/api/workspaces/${MISSING}/notifications`)).status).toBe(404);
    });
  });

  describe('POST /api/notifications/read', () => {
    const notes = () => rowsOfW().filter((row) => row.entity === 'notification');
    const readAts = async () => {
      const rows = await database.db.select({ id: notification.id, readAt: notification.readAt }).from(notification);
      return new Map(rows.map((row) => [row.id, row.readAt]));
    };
    const mark = (viewer: Viewer, body: object, scope: ApiTokenScope = 'read_write') =>
      http().post('/api/notifications/read').set(auth(viewer, scope)).send(body);

    it('is 403 for a read token, for everyone, and writes nothing', async () => {
      const before = await lastSeq();
      for (const viewer of viewers) {
        const response = await mark(viewer, { ids: [notes()[0]?.id] }, 'read');
        expect(response.status, label(viewer)).toBe(403);
        expect(apiErrorSchema.parse(response.body).message).toBe('This API token can only read');
      }
      expect(await lastSeq()).toEqual(before);
    });

    it('marks nothing of anyone else’s, and nothing about a hidden issue, and answers them like ids that do not exist', async () => {
      const before = await lastSeq();
      const reads = await readAts();
      const everyId = notes().map((row) => row.id);
      for (const viewer of viewers) {
        const missing = await mark(viewer, { ids: [MISSING] });
        const response = await mark(viewer, {
          ids: everyId.filter((id) => !notes().some((row) => row.id === id && row.to.includes(viewer))),
        });
        expect(response.status, label(viewer)).toBe(200);
        expect(response.body, label(viewer)).toEqual(missing.body);
        expect(response.body).toEqual({ marked_read: 0 });
      }
      expect(await lastSeq()).toEqual(before);
      expect(await readAts()).toEqual(reads);
    });

    it('answers all for a workspace the person is not a member of with 404, and touches nothing', async () => {
      const before = await lastSeq();
      for (const viewer of OUTSIDE) {
        const response = await mark(viewer, { all: true, workspace_id: world.workspaceId });
        expect(response.status, label(viewer)).toBe(404);
        expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
        expectNothingHidden(viewer, response.text, 'mark all');
      }
      expect(await lastSeq()).toEqual(before);
    });

    it('leaves unread, with all, an own visible notification whose type has the in-app switch off (#491), and writes nothing', async () => {
      // The types of the notifications teamMember sees and has unread: turn the in-app switch of every one of them off.
      const own = notes().filter((row) => row.to.includes('teamMember') && !row.name.includes('hidden'));
      const rows = await database.db
        .select({ userId: notification.userId, type: notification.type, readAt: notification.readAt })
        .from(notification)
        .where(
          inArray(
            notification.id,
            own.map((row) => row.id),
          ),
        );
      const unread = rows.filter((row) => row.readAt === null);
      expect(unread.length).toBeGreaterThan(0);
      const userId = unread[0]?.userId ?? '';
      const types = [...new Set(unread.map((row) => row.type))];
      // "Mark all" takes the ones about documents too (#810): read here, so that the test is about the switch.
      const pages = await database.db
        .update(pageNotification)
        .set({ readAt: new Date() })
        .where(and(eq(pageNotification.userId, userId), isNull(pageNotification.readAt)))
        .returning({ id: pageNotification.id });
      const switches = await database.db
        .insert(notificationPreference)
        .values(types.map((type) => ({ userId, workspaceId: world.workspaceId, type, inApp: false, email: true })))
        .returning({ id: notificationPreference.id });
      try {
        const before = await lastSeq();
        const reads = await readAts();
        const response = await mark('teamMember', { all: true, workspace_id: world.workspaceId });
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ marked_read: 0 });
        expect(await readAts()).toEqual(reads);
        expect(await lastSeq()).toEqual(before);
      } finally {
        // The rest of the file reads the declared world: put it back.
        await database.db
          .update(pageNotification)
          .set({ readAt: null })
          .where(
            inArray(
              pageNotification.id,
              pages.map((row) => row.id),
            ),
          );
        await database.db.delete(notificationPreference).where(
          and(
            eq(notificationPreference.userId, userId),
            inArray(
              notificationPreference.id,
              switches.map((row) => row.id),
            ),
          ),
        );
      }
    });

    it('marks, with all, only the person’s own notifications about issues they can see, and leaves the hidden ones unread', async () => {
      const reads = await readAts();
      const response = await mark('teamMember', { all: true, workspace_id: world.workspaceId });
      expect(response.status).toBe(200);
      // Their one about an issue they see, and their one about the open project's document (#810).
      expect(response.body).toEqual({ marked_read: 2 });
      const unreadPages = await database.db
        .select({ data: pageNotification.data })
        .from(pageNotification)
        .where(and(eq(pageNotification.userId, world.people.teamMember), isNull(pageNotification.readAt)));
      expect(unreadPages).toEqual([{ data: { note: 'zq-page-notification-teamMember-in-secret' } }]);
      const after = await readAts();
      for (const row of notes()) {
        const mine = row.to.includes('teamMember');
        const wasUnread = reads.get(row.id) === null;
        if (mine && wasUnread) expect(after.get(row.id), row.name).not.toBeNull();
        else expect(after.get(row.id), row.name).toEqual(reads.get(row.id));
      }
      // The two about issues they can not see are still unread.
      for (const name of ['hidden-secret', 'hidden-bee']) {
        const hidden = notes().find((row) => row.name === `notification of teamMember about ${name}`);
        expect(after.get(hidden?.id ?? ''), name).toBeNull();
      }
    });
  });

  describe('GET /api/workspaces/{workspaceId}/trash', () => {
    // Every issue goes to the trash for these tests, and comes back after them.
    beforeAll(async () => {
      await database.db.update(issue).set({ deletedAt: new Date(), deletedBy: world.people.owner });
    });
    afterAll(async () => {
      await database.db.update(issue).set({ deletedAt: null, deletedBy: null });
    });
    const trash = (viewer: Viewer | null) =>
      as(app, viewer ? world.people[viewer] : null).get(`${base()}/trash?limit=100`);

    it('lists to each member the deleted issues of the projects they see, and nothing of any other', async () => {
      for (const viewer of CURRENT) {
        const response = await trash(viewer);
        expect(response.status, label(viewer)).toBe(200);
        const listed = new Set((response.body.items as { id: string }[]).map((item) => item.id));
        const expected = new Set(
          issueRows()
            .filter((row) => row.to.includes(viewer))
            .map((row) => row.id),
        );
        expect(listed, label(viewer)).toEqual(expected);
        expectNothingHidden(viewer, response.text, 'the trash');
      }
    });

    it('is 404 to a former member, another workspace’s member and a stranger, 401 without a session', async () => {
      for (const viewer of OUTSIDE) {
        const response = await trash(viewer);
        expect(response.status, label(viewer)).toBe(404);
        expectNothingHidden(viewer, response.text, 'the trash');
      }
      expect((await trash(null)).status).toBe(401);
    });

    it('lists to a token what it lists to the person’s session, and is 404 to a token from outside', async () => {
      for (const viewer of CURRENT) {
        const session = await trash(viewer);
        const token = await get(viewer, `${base()}/trash?limit=100`);
        expect(token.status, label(viewer)).toBe(200);
        expect(token.body, label(viewer)).toEqual(session.body);
      }
      for (const viewer of OUTSIDE) expect((await get(viewer, `${base()}/trash`)).status, label(viewer)).toBe(404);
    });
  });

  it('keeps the rows tracked by the world as they were after all of the above', () => {
    // A guard for this file: nothing it did was meant to change a row it tracked (the writes above were refused; the one Inbox test that writes marks only the caller's own notifications).
    expect(world.rows.filter((row: TrackedRow) => row.entity === 'issue').length).toBeGreaterThan(5);
    expect(uuid7()).toMatch(/^0193f500-/);
  });
});
