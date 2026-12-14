import type { SyncChange, SyncEntity } from '@thrustq/shared';
import { syncEntities } from '@thrustq/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyPullChanges, type LocalDatabase, openLocalDatabase, type PullChanges } from '../local-db';
import {
  ANA,
  BEN,
  id,
  pull,
  remove,
  rows,
  SEC,
  TEAM,
  upsert,
  useFreshIndexedDb,
  WEB,
  WORKSPACE,
} from '../local-db/testing';
import { loadStore } from './load';
import {
  personLabel,
  Query,
  Selection,
  selectProjectsOf,
  selectProjectViewers,
  selectTeamMembers,
  selectTeams,
  selectTeamsOf,
  selectUser,
  selectWorkspace,
  selectWorkspaceMembers,
} from './query';
import { Store } from './store';

// The organization rows in the local copy (#178): workspace, teams, team members, projects, project members,
// workspace members and the user directory, through the real pull path, and what the selectors make of them.

const CAL = id('a3'); // a member of the workspace, in no team
const DEE = id('a4'); // a former member, still in the directory
const EVE = id('a5'); // in the team and in the private project
const FAY = id('a6'); // in the private project's rows, but not in the team
const OTHER_TEAM = id('b2');
const APPS = id('c4'); // a public project of the other team, archived
const HIDDEN = id('c5'); // a private project of the other team

const person = (userId: string, name: string | null, email?: string) => rows.user(userId, name, email);

/** What the server sends Ana, an owner, on a first sync: everything of the workspace. */
const OWNER_SYNC: SyncChange[] = [
  upsert('workspace', rows.workspace()),
  upsert('user', person(ANA, 'Ana')),
  upsert('user', person(BEN, 'Ben')),
  upsert('user', person(CAL, null, 'cal@example.com')),
  upsert('user', person(DEE, 'Dee')),
  upsert('user', person(EVE, 'Eve')),
  upsert('user', person(FAY, 'Fay')),
  upsert('workspace_member', rows.workspaceMember(id('a11'), ANA, 'owner')),
  upsert('workspace_member', rows.workspaceMember(id('a12'), BEN)),
  upsert('workspace_member', rows.workspaceMember(id('a13'), CAL)),
  upsert('workspace_member', rows.workspaceMember(id('a14'), DEE, 'member', '2026-12-07T09:00:00.000Z')),
  upsert('workspace_member', rows.workspaceMember(id('a15'), EVE)),
  upsert('workspace_member', rows.workspaceMember(id('a16'), FAY)),
  upsert('team', rows.team()),
  upsert('team', { ...rows.team(OTHER_TEAM), name: 'Apps', default_project_id: APPS }),
  upsert('team_member', { ...rows.teamMember(id('b3')), user_id: BEN }),
  upsert('team_member', { ...rows.teamMember(id('b4')), user_id: EVE }),
  // Dee left the workspace but is still in the team's rows.
  upsert('team_member', { ...rows.teamMember(id('b5')), user_id: DEE }),
  upsert('team_member', { ...rows.teamMember(id('b6'), OTHER_TEAM), user_id: ANA }),
  upsert('project', { ...rows.project(WEB, 'WEB'), name: 'Website' }),
  upsert('project', { ...rows.project(SEC, 'SEC'), name: 'Security', access: 'private' }),
  upsert('project', { ...rows.project(APPS, 'APP'), team_id: OTHER_TEAM, archived_at: '2026-12-01T00:00:00.000Z' }),
  upsert('project', { ...rows.project(HIDDEN, 'HID'), team_id: OTHER_TEAM, access: 'private' }),
  upsert('project_member', { ...rows.projectMember(id('c11'), SEC), user_id: BEN }),
  upsert('project_member', { ...rows.projectMember(id('c12'), SEC), user_id: DEE }),
  upsert('project_member', { ...rows.projectMember(id('c13'), SEC), user_id: FAY }),
  upsert('project_member', { ...rows.projectMember(id('c14'), HIDDEN), user_id: ANA }),
];

const BOOTSTRAP = { workspace: true, teams: [TEAM, OTHER_TEAM], projects: [WEB, SEC, APPS, HIDDEN] };
const ownerSync = pull('10', OWNER_SYNC, { bootstrap: BOOTSTRAP });

const run = <T>(store: Store, select: (query: Query) => T) => select(new Query(store));
const names = (users: readonly { name: string | null }[]) => users.map((user) => user.name);

async function onDisk(db: LocalDatabase) {
  const result: Record<string, unknown[]> = {};
  for (const entity of syncEntities) result[entity] = await db[entity].orderBy('id').toArray();
  return result;
}

function inMemory(store: Store) {
  const result: Record<string, unknown[]> = {};
  for (const entity of syncEntities) {
    result[entity] = [...store.confirmed[entity].values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  }
  return result;
}

describe('organization data in the local copy', () => {
  let db: LocalDatabase;
  let store: Store;

  /** Applies a pull to disk and memory alike and checks both hold the same rows. */
  async function both(response: PullChanges) {
    await applyPullChanges(db, response, { resultMarkAtSend: 0 });
    store.batch((tx) => tx.applyPull(response));
    expect(inMemory(store)).toEqual(await onDisk(db));
  }

  beforeEach(async () => {
    useFreshIndexedDb();
    ({ db } = await openLocalDatabase(ANA, WORKSPACE));
    store = new Store();
    await both(ownerSync);
  });

  it('stores the workspace, teams, members, projects and the directory, on disk and in memory', async () => {
    const entities: SyncEntity[] = [
      'workspace',
      'user',
      'workspace_member',
      'team',
      'team_member',
      'project',
      'project_member',
    ];
    const counts = await Promise.all(entities.map((entity) => db[entity].count()));
    expect(counts).toEqual([1, 6, 6, 2, 4, 4, 4]);
    expect(entities.map((entity) => store.rows(entity).length)).toEqual(counts);
  });

  it('brings the rows back from disk after a restart', async () => {
    const reloaded = new Store();
    await loadStore(reloaded, db);
    expect(inMemory(reloaded)).toEqual(inMemory(store));
    expect(run(reloaded, (query) => selectProjectViewers(query, SEC)).map((user) => user.id)).toEqual(
      run(store, (query) => selectProjectViewers(query, SEC)).map((user) => user.id),
    );
  });

  describe('selectors', () => {
    it('gives the workspace and a directory entry, former members included', () => {
      expect(run(store, (query) => selectWorkspace(query, WORKSPACE))?.name).toBe('Acme');
      expect(run(store, (query) => selectUser(query, DEE))?.name).toBe('Dee');
      expect(run(store, (query) => selectUser(query, id('ffff')))).toBeUndefined();
    });

    it('names a person without a name by their email', () => {
      const cal = run(store, (query) => selectUser(query, CAL));
      expect(cal && personLabel(cal)).toBe('cal@example.com');
      expect(personLabel({ name: '  ', email: 'x@example.com' })).toBe('x@example.com');
    });

    it('lists my teams by name, and every held team for an owner', () => {
      expect(run(store, (query) => selectTeamsOf(query, ANA)).map((team) => team.name)).toEqual(['Apps']);
      expect(run(store, (query) => selectTeamsOf(query, BEN)).map((team) => team.name)).toEqual(['Web']);
      expect(run(store, (query) => selectTeamsOf(query, CAL))).toEqual([]);
      expect(run(store, selectTeams).map((team) => team.name)).toEqual(['Apps', 'Web']);
    });

    it('lists the projects of a team by name, archived ones only when asked', () => {
      expect(run(store, (query) => selectProjectsOf(query, TEAM)).map((project) => project.name)).toEqual([
        'Security',
        'Website',
      ]);
      expect(run(store, (query) => selectProjectsOf(query, OTHER_TEAM)).map((project) => project.prefix)).toEqual([
        'HID',
      ]);
      expect(
        run(store, (query) => selectProjectsOf(query, OTHER_TEAM, { archived: true })).map((project) => project.prefix),
      ).toEqual(['APP', 'HID']);
    });

    it('lists current members first, former ones only when asked, each with a name', () => {
      const current = run(store, (query) => selectWorkspaceMembers(query, WORKSPACE));
      expect(names(current.map((entry) => entry.user))).toEqual(['Ana', 'Ben', null, 'Eve', 'Fay']);
      expect(current.every((entry) => !entry.former)).toBe(true);
      const all = run(store, (query) => selectWorkspaceMembers(query, WORKSPACE, { former: true }));
      expect(all.at(-1)).toMatchObject({ former: true, user: { name: 'Dee' }, membership: { user_id: DEE } });
      expect(all).toHaveLength(6);
    });

    it('lists a team’s current members; a former member is not one', () => {
      expect(names(run(store, (query) => selectTeamMembers(query, TEAM)))).toEqual(['Ben', 'Eve']);
    });

    it('gives the people who can see a public project: owners and the team', () => {
      expect(names(run(store, (query) => selectProjectViewers(query, WEB)))).toEqual(['Ana', 'Ben', 'Eve']);
    });

    it('gives the people who can see a private project: owners and project members who are in the team', () => {
      // Fay is a project member but not in the team, Dee left, Eve is in the team but not in the project.
      expect(names(run(store, (query) => selectProjectViewers(query, SEC)))).toEqual(['Ana', 'Ben']);
    });

    it('gives the owners and the project members of an archived or other team’s project', () => {
      expect(names(run(store, (query) => selectProjectViewers(query, APPS)))).toEqual(['Ana']);
      expect(names(run(store, (query) => selectProjectViewers(query, HIDDEN)))).toEqual(['Ana']);
    });

    it('gives nobody for a project that is not in the local copy', () => {
      expect(run(store, (query) => selectProjectViewers(query, id('ffff')))).toEqual([]);
    });

    it('follows a role change, a removal and a rejoin', async () => {
      const viewers = () => names(run(store, (query) => selectProjectViewers(query, WEB)));
      await both(pull('11', [upsert('workspace_member', rows.workspaceMember(id('a11'), ANA, 'member'))]));
      expect(viewers()).toEqual(['Ben', 'Eve']);
      await both(
        pull('12', [
          upsert('workspace_member', rows.workspaceMember(id('a12'), BEN, 'member', '2026-12-09T09:00:00.000Z')),
        ]),
      );
      expect(viewers()).toEqual(['Eve']);
      await both(pull('13', [upsert('workspace_member', rows.workspaceMember(id('a12'), BEN))]));
      expect(viewers()).toEqual(['Ben', 'Eve']);
    });

    it('follows a project turning private and public again', async () => {
      const viewers = () => names(run(store, (query) => selectProjectViewers(query, WEB)));
      await both(pull('11', [upsert('project', { ...rows.project(WEB, 'WEB'), access: 'private' })]));
      expect(viewers()).toEqual(['Ana']);
      await both(pull('12', [upsert('project_member', { ...rows.projectMember(id('c15'), WEB), user_id: EVE })]));
      expect(viewers()).toEqual(['Ana', 'Eve']);
      await both(pull('13', [upsert('project', rows.project(WEB, 'WEB'))]));
      expect(viewers()).toEqual(['Ana', 'Ben', 'Eve']);
    });

    it('updates a selection only when what it read changed', () => {
      const selection = new Selection(store, (query) => selectProjectViewers(query, WEB).map((user) => user.id));
      const first = selection.getSnapshot();
      store.batch((tx) => tx.putConfirmed('team', { ...rows.team(), name: 'Renamed' }));
      store.batch((tx) => tx.putConfirmed('user', person(CAL, 'Cal')));
      expect(selection.getSnapshot()).toBe(first);
      store.batch((tx) => tx.putConfirmed('team_member', { ...rows.teamMember(id('b7')), user_id: CAL }));
      expect(selection.getSnapshot()).toEqual([ANA, BEN, CAL, EVE]);
    });
  });

  describe('purge', () => {
    it('removes a purged project from every selector', async () => {
      await both(pull('11', [], { purge: { projects: [SEC] } }));
      expect(run(store, (query) => selectProjectsOf(query, TEAM)).map((project) => project.id)).toEqual([WEB]);
      expect(run(store, (query) => selectProjectsOf(query, TEAM, { archived: true })).map((p) => p.id)).toEqual([WEB]);
      expect(run(store, (query) => selectProjectViewers(query, SEC))).toEqual([]);
      expect(store.row('project', SEC)).toBeUndefined();
      expect(store.rows('project_member').filter((member) => member.project_id === SEC)).toEqual([]);
      expect(store.unique('projectByPrefix', 'SEC')).toBeUndefined();
      expect(store.groupIds('projectMembersByProject', SEC)).toEqual([]);
      expect(await db.project_member.where('project_id').equals(SEC).count()).toBe(0);
    });

    it('removes a purged team with its members and projects, and keeps the workspace-wide rows', async () => {
      await both(pull('11', [], { purge: { teams: [OTHER_TEAM], projects: [APPS, HIDDEN] } }));
      expect(run(store, selectTeams).map((team) => team.id)).toEqual([TEAM]);
      expect(run(store, (query) => selectTeamsOf(query, ANA))).toEqual([]);
      expect(run(store, (query) => selectProjectsOf(query, OTHER_TEAM, { archived: true }))).toEqual([]);
      expect(store.groupIds('teamMembersByTeam', OTHER_TEAM)).toEqual([]);
      // The directory and the members belong to the workspace, not to a team.
      expect(run(store, (query) => selectWorkspaceMembers(query, WORKSPACE, { former: true }))).toHaveLength(6);
      expect(run(store, (query) => selectUser(query, ANA))?.name).toBe('Ana');
    });

    it('lets a purged project come back with its next snapshot', async () => {
      await both(pull('11', [], { purge: { projects: [SEC] } }));
      await both(
        pull(
          '12',
          [
            upsert('project', { ...rows.project(SEC, 'SEC'), name: 'Security', access: 'private' }),
            upsert('project_member', { ...rows.projectMember(id('c11'), SEC), user_id: BEN }),
          ],
          { bootstrap: { projects: [SEC] } },
        ),
      );
      expect(names(run(store, (query) => selectProjectViewers(query, SEC)))).toEqual(['Ana', 'Ben']);
    });

    it('drops a team’s member row by delete, and a deleted project', async () => {
      await both(pull('11', [remove('team_member', id('b3')), remove('project', WEB)]));
      expect(names(run(store, (query) => selectTeamMembers(query, TEAM)))).toEqual(['Eve']);
      expect(run(store, (query) => selectProjectsOf(query, TEAM)).map((project) => project.id)).toEqual([SEC]);
    });
  });
});
