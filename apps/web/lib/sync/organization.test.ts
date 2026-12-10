import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type LocalDatabase, openLocalDatabase } from '../local-db';
import { ANA, BEN, id, pull, rows, TEAM, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { loadStore } from '../store/load';
import { Query, selectProjectsOf, selectProjectViewers, selectTeamsOf } from '../store/query';
import { Store } from '../store/store';
import { SyncEngine } from './engine';
import { manualEnvironment } from './environment';
import { processLock } from './lock';
import { type FakePulls, fakePulls, fakeServer } from './testing';

// Two clients of one workspace, each with its own local database and engine (#178): a project made by one shows up on
// the other after its next pull, and a project the person loses leaves every selector.

const NEW_PROJECT = id('c9');
const FIRST = [
  upsert('workspace', rows.workspace()),
  upsert('user', rows.user(ANA, 'Ana')),
  upsert('user', rows.user(BEN, 'Ben')),
  upsert('workspace_member', rows.workspaceMember(id('a11'), ANA, 'owner')),
  upsert('workspace_member', rows.workspaceMember(id('a12'), BEN)),
  upsert('team', rows.team()),
  upsert('team_member', { ...rows.teamMember(id('b3')), user_id: ANA }),
  upsert('team_member', { ...rows.teamMember(id('b4')), user_id: BEN }),
  upsert('project', rows.project(WEB, 'WEB')),
];
const firstSync = () => pull('1', FIRST, { bootstrap: { workspace: true, teams: [TEAM], projects: [WEB] } });

type Client = { userId: string; db: LocalDatabase; store: Store; engine: SyncEngine; pulls: FakePulls };

describe('organization data across two clients', () => {
  let clients: Client[] = [];

  async function openClient(userId: string): Promise<Client> {
    const { db } = await openLocalDatabase(userId, WORKSPACE);
    const store = new Store();
    const pulls = fakePulls();
    const server = fakeServer();
    const engine = new SyncEngine({
      db,
      store,
      userId,
      workspaceId: WORKSPACE,
      send: (request, signal) => server.send(request, signal),
      sendPull: (request, signal) => pulls.send(request, signal),
      lock: processLock,
      pushDelay: null,
      environment: manualEnvironment(),
    });
    await engine.load();
    const client = { userId, db, store, engine, pulls };
    clients.push(client);
    return client;
  }

  const projects = (client: Client, teamId = TEAM) =>
    selectProjectsOf(new Query(client.store), teamId).map((project) => project.prefix);

  beforeEach(() => useFreshIndexedDb());
  afterEach(() => {
    for (const client of clients) {
      client.engine.close();
      client.db.close();
    }
    clients = [];
  });

  it('shows a project made on one client on the other after its next pull', async () => {
    const [ana, ben] = [await openClient(ANA), await openClient(BEN)];
    ana.pulls.answer(firstSync());
    ben.pulls.answer(firstSync());
    await Promise.all([ana.engine.pull(), ben.engine.pull()]);
    expect(projects(ana)).toEqual(['WEB']);
    expect(projects(ben)).toEqual(['WEB']);

    // Ana makes OPS; the server logs the project, its member row for her and nothing else changes for Ben.
    const created = [
      upsert('project', { ...rows.project(NEW_PROJECT, 'OPS'), name: 'Operations' }),
      upsert('team', { ...rows.team(), updated_at: '2026-12-09T09:00:00.000Z' }),
    ];
    const next = () => pull('2', created, { bootstrap: { projects: [NEW_PROJECT] } });
    ana.pulls.answer(next());
    // Ben has not pulled yet: nothing changed on his side.
    expect(projects(ben)).toEqual(['WEB']);
    ben.pulls.answer(next());
    await ana.engine.pull();
    await ben.engine.pull();

    expect(projects(ana)).toEqual(['OPS', 'WEB']);
    expect(projects(ben)).toEqual(['OPS', 'WEB']);
    expect(ben.pulls.requests.at(-1)).toMatchObject({ cursor: '1', held: { teams: [TEAM], projects: [WEB] } });
    // On disk too: it is still there after Ben's tab reloads.
    const reloaded = new Store();
    await loadStore(reloaded, ben.db);
    expect(selectProjectViewers(new Query(reloaded), NEW_PROJECT).map((user) => user.name)).toEqual(['Ana', 'Ben']);
  });

  it('takes a purged project out of every selector on that client only', async () => {
    const [ana, ben] = [await openClient(ANA), await openClient(BEN)];
    ana.pulls.answer(firstSync());
    ben.pulls.answer(firstSync());
    await Promise.all([ana.engine.pull(), ben.engine.pull()]);

    // The project turned private with Ana only: Ben loses it, Ana keeps it.
    ben.pulls.answer(pull('2', [], { purge: { projects: [WEB] } }));
    ana.pulls.answer(
      pull('2', [
        upsert('project', { ...rows.project(WEB, 'WEB'), access: 'private' }),
        upsert('project_member', { ...rows.projectMember(id('c11'), WEB), user_id: ANA }),
      ]),
    );
    await Promise.all([ana.engine.pull(), ben.engine.pull()]);

    expect(projects(ben)).toEqual([]);
    expect(selectProjectViewers(new Query(ben.store), WEB)).toEqual([]);
    expect(ben.store.unique('projectByPrefix', 'WEB')).toBeUndefined();
    expect(await ben.db.project.count()).toBe(0);
    expect(selectTeamsOf(new Query(ben.store), BEN).map((team) => team.name)).toEqual(['Web']);
    expect(projects(ana)).toEqual(['WEB']);
    expect(selectProjectViewers(new Query(ana.store), WEB).map((user) => user.name)).toEqual(['Ana']);
  });
});
