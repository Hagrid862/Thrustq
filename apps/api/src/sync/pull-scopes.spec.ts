import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type PullResponse, pullResponseSchema, type SyncEntity } from '@thrustq/shared';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { assignmentMarker, label, team, teamMember, workspaceMember } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssue,
  createLabel,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { syncScopeOf } from './change-scope.js';
import { changes } from './change-writer.js';

// The workspace, team and user scopes over HTTP (#157), next to the project scope of `pull.spec.ts`: a row in the
// workspace scope reaches every current member of the workspace and nobody else, a row in a team scope only the team's
// members (and the owners), a row in the user scope only that person. On a first sync, on incremental pulls, and when
// someone loses or gains a team.
//
// Every pull is checked against every row of the fixture: who may receive it decides whether its id is in the answer,
// anywhere in the body, so a row can't leak through another field either.

type Viewer = 'owner' | 'alex' | 'ana' | 'ben' | 'nina' | 'removed' | 'outsider';

describe.runIf(hasTestDatabase)('POST /api/sync/pull: workspace, team and user scopes', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  // Workspace W: an owner in no team; team A with Alex and Ana; team B with Ben; Nina in the workspace and no team; a
  // removed member who is still in team A. Another workspace with its own owner, label and team.
  const people = {} as Record<Viewer, string>;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let teamA: { id: string; projectId: string };
  let teamB: { id: string; projectId: string };
  let benMarkerId: string;

  /** The fixture's rows, by `entity id`, with who may receive each one now. */
  const rows = new Map<string, { entity: SyncEntity; id: string; to: Set<Viewer> }>();
  const allow = (entity: SyncEntity, id: string, ...to: Viewer[]) =>
    rows.set(`${entity} ${id}`, { entity, id, to: new Set(to) });

  const members: Viewer[] = ['owner', 'alex', 'ana', 'ben', 'nina'];

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();

    const db = database.db;
    workspaceId = (await createWorkspace(db)).id;
    people.owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    const a = await createTeam(db, { workspaceId });
    const b = await createTeam(db, { workspaceId });
    teamA = { id: a.id, projectId: a.defaultProjectId };
    teamB = { id: b.id, projectId: b.defaultProjectId };
    const alex = await createTeamMember(db, { teamId: a.id });
    const ana = await createTeamMember(db, { teamId: a.id });
    const ben = await createTeamMember(db, { teamId: b.id });
    people.alex = alex.userId;
    people.ana = ana.userId;
    people.ben = ben.userId;
    people.nina = (await createWorkspaceMember(db, { workspaceId })).userId;
    const removed = await createTeamMember(db, { teamId: a.id });
    people.removed = removed.userId;
    await db
      .update(workspaceMember)
      .set({ removedAt: new Date() })
      .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, removed.userId)));
    const outsider = await createWorkspaceMember(db, { role: 'owner' });
    people.outsider = outsider.userId;
    otherWorkspaceId = outsider.workspaceId;

    // Workspace scope: a label of each workspace.
    const ownLabel = await createLabel(db, { workspaceId });
    const otherLabel = await createLabel(db, { workspaceId: otherWorkspaceId });
    const otherTeam = await createTeam(db, { workspaceId: otherWorkspaceId });
    // User scope: an issue in team A's project assigned to Alex, one assigned to Ben (who can't see that project).
    const forAlex = await createIssue(db, { projectId: teamA.projectId, assigneeId: people.alex });
    const forBen = await createIssue(db, { projectId: teamA.projectId, assigneeId: people.ben });
    const markerOf = async (issueId: string) =>
      (await db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, issueId)))[0]?.id as string;
    const alexMarker = await markerOf(forAlex.id);
    const benMarker = await markerOf(forBen.id);
    benMarkerId = benMarker;

    // Workspace scope: both workspaces, every membership (the removed one too) and its person. A former member keeps
    // their `workspace_member` and `user` rows, so comments and Activity keep a name: current members get them.
    const memberships = await db
      .select({ id: workspaceMember.id, userId: workspaceMember.userId, workspaceId: workspaceMember.workspaceId })
      .from(workspaceMember)
      .where(inArray(workspaceMember.workspaceId, [workspaceId, otherWorkspaceId]));
    const ofWorkspace = (id: string): Viewer[] => (id === workspaceId ? members : ['outsider']);

    await db.transaction(async (tx) => {
      await changes.upsert(tx, 'workspace', [workspaceId, otherWorkspaceId]);
      await changes.upsert(
        tx,
        'user',
        memberships.map((row) => row.userId),
      );
      await changes.upsert(
        tx,
        'workspace_member',
        memberships.map((row) => row.id),
      );
      await changes.upsert(tx, 'label', [ownLabel.id, otherLabel.id]);
      await changes.upsert(tx, 'team', [a.id, b.id, otherTeam.id]);
      await changes.upsert(tx, 'team_member', [alex.id, ana.id, ben.id, removed.id]);
      await changes.upsert(tx, 'assignment_marker', [alexMarker, benMarker]);
    });

    allow('workspace', workspaceId, ...members);
    allow('workspace', otherWorkspaceId, 'outsider');
    for (const row of memberships) {
      allow('workspace_member', row.id, ...ofWorkspace(row.workspaceId));
      allow('user', row.userId, ...ofWorkspace(row.workspaceId));
    }
    allow('label', ownLabel.id, ...members);
    allow('label', otherLabel.id, 'outsider');
    allow('team', otherTeam.id, 'outsider');
    allow('team', a.id, 'owner', 'alex', 'ana');
    allow('team_member', alex.id, 'owner', 'alex', 'ana');
    allow('team_member', ana.id, 'owner', 'alex', 'ana');
    allow('team_member', removed.id, 'owner', 'alex', 'ana');
    allow('team', b.id, 'owner', 'ben');
    allow('team_member', ben.id, 'owner', 'ben');
    // The owner and Ana see the issue, not Alex's marker; nobody gets Ben's until he can see the project.
    allow('assignment_marker', alexMarker, 'alex');
    allow('assignment_marker', benMarker);
  });

  afterAll(() => app?.close());

  interface Held {
    teams: readonly string[];
    projects: readonly string[];
  }
  interface Synced {
    cursor: string;
    held: Held;
  }

  const workspaceOf = (viewer: Viewer) => (viewer === 'outsider' ? otherWorkspaceId : workspaceId);

  function send(viewer: Viewer, cursor: string | null, held: Held, workspace = workspaceOf(viewer)) {
    return request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, people[viewer])
      .send({ protocol_version: 1, workspace_id: workspace, cursor, held });
  }

  async function pull(viewer: Viewer, from: Synced | null) {
    const response = await send(viewer, from?.cursor ?? null, from?.held ?? { teams: [], projects: [] });
    expect(response.status, `${viewer}: ${JSON.stringify(response.body)}`).toBe(200);
    const answer: PullResponse = pullResponseSchema.parse(response.body);
    if (answer.type !== 'changes') throw new Error(`${viewer}: expected changes, got ${answer.type}`);
    const held = from?.held ?? { teams: [], projects: [] };
    const next: Synced = {
      cursor: answer.cursor,
      held: {
        teams: [...held.teams.filter((id) => !answer.purge.teams.includes(id)), ...answer.bootstrap.teams],
        projects: [...held.projects.filter((id) => !answer.purge.projects.includes(id)), ...answer.bootstrap.projects],
      },
    };
    // What the answer shows: everything but `purge`, which only names scopes the client already had.
    const { purge: _purge, ...shown } = answer;
    return { answer, body: JSON.stringify(shown), next };
  }

  /**
   * Every fixture row whose `entity id` is in `expected` is in the answer as an upsert; every row the viewer may not
   * receive has its id nowhere in the answer (`purge` aside, which names only scopes the client held). Rows the viewer may receive but that didn't change aren't checked.
   */
  function expectRows(viewer: Viewer, pulled: { answer: PullResponse; body: string }, expected: readonly string[]) {
    if (pulled.answer.type !== 'changes') throw new Error('expected changes');
    const upserts = new Set(pulled.answer.changes.filter((c) => c.op === 'upsert').map((c) => `${c.entity} ${c.id}`));
    for (const [key, row] of rows) {
      if (!row.to.has(viewer)) {
        expect(pulled.body, `${viewer} must not receive ${key} (${syncScopeOf[row.entity]} scope)`).not.toContain(
          row.id,
        );
      } else if (expected.includes(key)) {
        expect(upserts.has(key), `${viewer} must receive ${key} (${syncScopeOf[row.entity]} scope)`).toBe(true);
      }
    }
  }

  const allowedTo = (viewer: Viewer) => [...rows].filter(([, row]) => row.to.has(viewer)).map(([key]) => key);

  const synced = {} as Record<Viewer, Synced>;

  it('first sync: each row reaches exactly the people of its scope', async () => {
    for (const viewer of [...members, 'outsider'] as Viewer[]) {
      const pulled = await pull(viewer, null);
      expectRows(viewer, pulled, allowedTo(viewer));
      synced[viewer] = pulled.next;
    }
  });

  it('refuses a removed member, also with a cursor, and gives the outsider nothing of this workspace', async () => {
    expect((await send('removed', null, { teams: [], projects: [] }, workspaceId)).status).toBe(404);
    expect((await send('removed', '0', { teams: [teamA.id], projects: [] }, workspaceId)).status).toBe(404);
    const outsider = await send('outsider', null, { teams: [], projects: [] }, workspaceId);
    expect(outsider.status).toBe(404);
    for (const [, row] of rows) if (!row.to.has('outsider')) expect(outsider.text).not.toContain(row.id);
  });

  it('incremental pulls: a change reaches exactly the people of its scope', async () => {
    // A change of every row of the fixture.
    await database.db.transaction(async (tx) => {
      for (const { entity, id } of rows.values()) {
        if (entity === 'label')
          await tx
            .update(label)
            .set({ name: `Renamed ${id.slice(-6)}` })
            .where(eq(label.id, id));
        if (entity === 'team')
          await tx
            .update(team)
            .set({ name: `Renamed ${id.slice(-6)}` })
            .where(eq(team.id, id));
        if (entity === 'assignment_marker') {
          await tx.update(assignmentMarker).set({ assignmentSeenAt: new Date() }).where(eq(assignmentMarker.id, id));
        }
        await changes.upsert(tx, entity, id);
      }
    });
    for (const viewer of [...members, 'outsider'] as Viewer[]) {
      const pulled = await pull(viewer, synced[viewer]);
      expect(pulled.answer.type === 'changes' && pulled.answer.purge).toEqual({ teams: [], projects: [] });
      expectRows(viewer, pulled, allowedTo(viewer));
      synced[viewer] = pulled.next;
    }
  });

  it('losing a team: its team and its projects are purged, and its rows stop', async () => {
    const [membership] = await database.db.transaction(async (tx) => {
      const deleted = await tx
        .delete(teamMember)
        .where(and(eq(teamMember.teamId, teamA.id), eq(teamMember.userId, people.alex)))
        .returning();
      await changes.delete(tx, 'team_member', deleted);
      return deleted;
    });
    if (!membership) throw new Error('Alex was in team A');
    // The row is gone: the people of team A get its `delete`, and nobody gets it again.
    rows.delete(`team_member ${membership.id}`);
    // Alex sees nothing of team A any more: not the team, not its members, not their own marker in its project.
    for (const [key, row] of rows) {
      if (key.startsWith('team ') && row.id === teamA.id) row.to.delete('alex');
      if (row.entity === 'team_member') row.to.delete('alex');
      if (row.entity === 'assignment_marker') row.to.delete('alex');
    }

    // Changes in team A after the loss.
    await database.db.transaction(async (tx) => {
      await tx.update(team).set({ name: 'Team A, later' }).where(eq(team.id, teamA.id));
      await changes.upsert(tx, 'team', teamA.id);
      for (const row of rows.values())
        if (row.entity === 'assignment_marker') await changes.upsert(tx, row.entity, row.id);
    });

    const alex = await pull('alex', synced.alex);
    if (alex.answer.type !== 'changes') throw new Error('expected changes');
    expect(alex.answer.purge.teams).toEqual([teamA.id]);
    expect(alex.answer.purge.projects).toEqual([teamA.projectId]);
    expect(alex.body).not.toContain('Team A, later');
    expect(alex.body).not.toContain(membership.id);
    expectRows('alex', alex, []);

    const ana = await pull('ana', synced.ana);
    expect(ana.body).toContain('Team A, later');
    expectRows('ana', ana, [`team ${teamA.id}`]);
    expect(ana.answer.type === 'changes' && ana.answer.changes).toContainEqual({
      entity: 'team_member',
      id: membership.id,
      op: 'delete',
    });
    synced.alex = alex.next;
    synced.ana = ana.next;
  });

  it('gaining a team: a bootstrap with its team, its members and the person’s own rows in its projects', async () => {
    const joined = await createTeamMember(database.db, { teamId: teamA.id, userId: people.ben });
    await database.db.transaction((tx) => changes.upsert(tx, 'team_member', joined.id));
    allow('team_member', joined.id, 'owner', 'ana', 'ben');
    for (const row of rows.values()) {
      if (row.entity === 'team' && row.id === teamA.id) row.to.add('ben');
      if (row.entity === 'team_member' && row.to.has('ana')) row.to.add('ben');
    }
    const benMarker = rows.get(`assignment_marker ${benMarkerId}`);
    if (!benMarker) throw new Error('Ben’s marker is in the fixture');
    benMarker.to.add('ben');

    const ben = await pull('ben', synced.ben);
    if (ben.answer.type !== 'changes') throw new Error('expected changes');
    expect(ben.answer.bootstrap).toEqual({ workspace: false, teams: [teamA.id], projects: [teamA.projectId] });
    expect(ben.answer.purge).toEqual({ teams: [], projects: [] });
    expectRows('ben', ben, [
      `team ${teamA.id}`,
      `team_member ${joined.id}`,
      ...[...rows].filter(([, row]) => row.entity === 'team_member' && row.to.has('ana')).map(([key]) => key),
      `assignment_marker ${benMarker.id}`,
    ]);
    // Ben's own team stays as it was; the others see Ben join, and nobody else gets Ben's marker.
    expect(ben.answer.changes.some((c) => c.id === teamB.id)).toBe(false);
    for (const viewer of ['owner', 'ana', 'alex', 'nina'] as Viewer[]) {
      const pulled = await pull(viewer, synced[viewer]);
      expectRows(
        viewer,
        pulled,
        rows.get(`team_member ${joined.id}`)?.to.has(viewer) ? [`team_member ${joined.id}`] : [],
      );
      synced[viewer] = pulled.next;
    }
  });

  it('a new member of the workspace gets its workspace rows (workspace, people, memberships, labels) on the first sync, and nothing of the teams', async () => {
    const newcomer = await createWorkspaceMember(database.db, { workspaceId });
    const first = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, newcomer.userId)
      .send({ protocol_version: 1, workspace_id: workspaceId, cursor: null, held: { teams: [], projects: [] } });
    expect(first.status).toBe(200);
    for (const row of rows.values()) {
      if (syncScopeOf[row.entity] === 'workspace' && row.to.has('nina')) expect(first.text).toContain(row.id);
      else expect(first.text).not.toContain(row.id);
    }
  });
});
