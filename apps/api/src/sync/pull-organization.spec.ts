import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  type PullResponse,
  pullResponseSchema,
  pushResponseSchema,
  type SyncEntity,
} from '@thrustq/shared';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { project, projectMember, team, teamMember, user, workspaceMember } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
  createWorkspaceMember,
} from '../test/factories.js';
import { createLeakFixture, expectNoLeak, type LeakFixture, type LeakViewer } from '../test/leak.js';
import { changes } from './change-writer.js';

// The organization rows in pull (#177): the workspace, teams, team members, projects, project members and the user
// directory, over HTTP, written by the real mutations (#85 to #89). Who receives what, by scope, on a first sync and
// on the next pull after a write; the purge when access is lost; and the user directory, which holds people of the
// same workspace only.
//
// The leak helper of #64 checks the projects. The organization rows have ids and names of their own, so every pull is
// also checked against every row of the fixture: who may receive it decides whether its id is in the answer, anywhere
// in the body.

let counter = 0;
const uuid7 = () => `0193f500-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

type Person = 'owner' | 'teamMember' | 'projectMember' | 'ben' | 'nonMember' | 'dual' | 'outsider' | 'xOnly';

/** A person at a workspace, with what their client holds after each pull. */
interface Session {
  readonly viewer: LeakViewer;
  cursor: string | null;
  teams: string[];
  projects: string[];
}

describe.runIf(hasTestDatabase)('POST /api/sync/pull: organization rows', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;

  // Workspace W is the leak fixture: owner, team T (a member, a member of the private project, a removed member),
  // a public and a private project, and a member in no team. Added here: team B with Ben, who is also the only member
  // of B's private project, and `dual`, a person of W (in no team) who is also in workspace X with `xOnly`.
  let workspaceX: string;
  let teamB: { id: string; triage: string; privateProject: string };
  const people = {} as Record<Person, string>;
  const names = {} as Record<Person, { email: string; name: string }>;

  /** The organization rows of the fixture by `entity id`, and who may receive each one on a first sync. */
  const rows = new Map<
    string,
    { entity: SyncEntity; id: string; to: Set<Person>; workspaces: Set<string>; label: string }
  >();
  /** A person in two workspaces has one `user` row in both, so the same row can be allowed twice. */
  const allow = (entity: SyncEntity, id: string, label: string, workspaceId: string, ...to: Person[]) => {
    const key = `${entity} ${id}`;
    const known = rows.get(key);
    rows.set(key, {
      entity,
      id,
      label,
      to: new Set([...(known?.to ?? []), ...to]),
      workspaces: new Set([...(known?.workspaces ?? []), workspaceId]),
    });
  };
  const teamT: Person[] = ['teamMember', 'projectMember'];

  const w: Person[] = ['owner', 'teamMember', 'projectMember', 'ben', 'nonMember', 'dual'];

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();

    const db = database.db;
    fixture = await createLeakFixture(db);
    const workspaceId = fixture.workspace.id;
    const { viewers } = fixture;
    people.owner = viewers.owner.actor.userId;
    people.teamMember = viewers.teamMember.actor.userId;
    people.projectMember = viewers.projectMember.actor.userId;
    people.nonMember = viewers.nonMember.actor.userId;
    people.outsider = viewers.outsider.actor.userId;
    workspaceX = viewers.outsiderAtHome.actor.workspaceId;

    const b = await createTeam(db, { workspaceId });
    const ben = await createTeamMember(db, { teamId: b.id });
    people.ben = ben.userId;
    const privateB = await createProject(db, { teamId: b.id, access: 'private' });
    await createProjectMember(db, { projectId: privateB.id, userId: ben.userId });
    teamB = { id: b.id, triage: b.defaultProjectId, privateProject: privateB.id };

    const dual = await createWorkspaceMember(db, { workspaceId });
    people.dual = dual.userId;
    await createWorkspaceMember(db, { workspaceId: workspaceX, userId: dual.userId });
    people.xOnly = (await createWorkspaceMember(db, { workspaceId: workspaceX })).userId;

    // Every person's directory entry as the database has it.
    for (const row of await db
      .select({ id: user.id, email: user.email, name: user.name })
      .from(user)
      .where(inArray(user.id, Object.values(people)))) {
      const person = (Object.keys(people) as Person[]).find((key) => people[key] === row.id) as Person;
      names[person] = { email: row.email ?? '', name: row.name ?? `no name ${row.id}` };
    }

    // The rows of both workspaces, with who gets each.
    const t = fixture.team.id;
    const memberships = await db
      .select({ id: workspaceMember.id, userId: workspaceMember.userId, workspaceId: workspaceMember.workspaceId })
      .from(workspaceMember)
      .where(inArray(workspaceMember.workspaceId, [workspaceId, workspaceX]));
    for (const row of memberships) {
      const inW = row.workspaceId === workspaceId;
      // Everyone who is or was in the workspace has a directory entry in it (comments and Activity keep a name).
      // `dual` is in both: their row is in both workspaces' directories, and only their own people receive it there.
      const to: Person[] = inW ? w : ['outsider', 'dual', 'xOnly'];
      allow('workspace_member', row.id, `membership of ${row.userId}`, row.workspaceId, ...to);
      allow('user', row.userId, `directory entry of ${row.userId}`, row.workspaceId, ...to);
    }
    allow('workspace', workspaceId, 'workspace W', workspaceId, ...w);
    allow('workspace', workspaceX, 'workspace X', workspaceX, 'outsider', 'dual', 'xOnly');

    const ofTeam = (teamId: string): Person[] => (teamId === t ? teamT : ['ben']);
    for (const row of await db.select().from(team).where(eq(team.workspaceId, workspaceId))) {
      allow('team', row.id, `team ${row.name}`, workspaceId, 'owner', ...ofTeam(row.id));
    }
    for (const row of await db
      .select()
      .from(teamMember)
      .where(inArray(teamMember.teamId, [t, b.id]))) {
      allow('team_member', row.id, `team member ${row.userId}`, workspaceId, 'owner', ...ofTeam(row.teamId));
    }
    for (const row of await db.select().from(project).where(eq(project.workspaceId, workspaceId))) {
      // A private project: its members and the owners. The others of its team see the team's public projects.
      const to: Person[] =
        row.id === fixture.private.project.id
          ? ['projectMember']
          : row.id === teamB.privateProject
            ? ['ben']
            : ofTeam(row.teamId);
      allow('project', row.id, `project ${row.name}`, workspaceId, 'owner', ...to);
    }
    for (const row of await db
      .select()
      .from(projectMember)
      .where(inArray(projectMember.projectId, [fixture.private.project.id, teamB.privateProject]))) {
      const inT = row.projectId === fixture.private.project.id;
      allow(
        'project_member',
        row.id,
        `project member ${row.userId}`,
        workspaceId,
        'owner',
        inT ? 'projectMember' : 'ben',
      );
    }
  });

  afterAll(() => app?.close());

  // --- Sessions ---------------------------------------------------------------------------------------------------

  const viewerOf = (person: Person, workspaceId?: string): LeakViewer => ({
    name: person,
    actor: { userId: people[person], workspaceId: workspaceId ?? fixture.workspace.id },
    sees: { public: false, private: false },
  });
  const sessionOf = (person: Person, workspaceId?: string): Session => ({
    viewer: viewerOf(person, workspaceId),
    cursor: null,
    teams: [],
    projects: [],
  });

  const send = (session: Session) =>
    request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, session.viewer.actor.userId)
      .send({
        protocol_version: 1,
        workspace_id: session.viewer.actor.workspaceId,
        cursor: session.cursor,
        held: { teams: session.teams, projects: session.projects },
      });

  /** Pulls and moves the session on as a client does: the cursor, and the held scopes without `purge`, with `bootstrap`. */
  async function pull(session: Session) {
    const response = await send(session);
    expect(response.status, `${session.viewer.name}: ${JSON.stringify(response.body)}`).toBe(200);
    const answer = pullResponseSchema.parse(response.body);
    if (answer.type !== 'changes') throw new Error(`${session.viewer.name}: expected changes, got ${answer.type}`);
    session.cursor = answer.cursor;
    session.teams = [...session.teams.filter((id) => !answer.purge.teams.includes(id)), ...answer.bootstrap.teams];
    session.projects = [
      ...session.projects.filter((id) => !answer.purge.projects.includes(id)),
      ...answer.bootstrap.projects,
    ];
    // What the answer shows: everything but `purge`, which only names scopes the client already held.
    const { purge: _purge, ...shown } = answer;
    return { answer, body: JSON.stringify(shown) };
  }

  /** The upserts of an answer, with their rows. */
  const upserts = (answer: Extract<PullResponse, { type: 'changes' }>, entity?: SyncEntity) =>
    answer.changes.flatMap((c) =>
      c.op === 'upsert' && (entity === undefined || c.entity === entity)
        ? [{ entity: c.entity, id: c.id, row: c.row as Record<string, unknown> }]
        : [],
    );

  /** Every row of the fixture the person may receive is in the answer; every other row has its id nowhere in it. */
  function expectFixtureRows(person: Person, workspaceId: string, pulled: Awaited<ReturnType<typeof pull>>) {
    const got = new Set(upserts(pulled.answer).map((c) => `${c.entity} ${c.id}`));
    for (const [key, row] of rows) {
      if (row.to.has(person) && row.workspaces.has(workspaceId)) {
        expect(got.has(key), `${person} must receive ${row.label} (${key})`).toBe(true);
      } else {
        expect(pulled.body, `${person} must not receive ${row.label} (${key})`).not.toContain(row.id);
      }
    }
  }

  // --- Writes -----------------------------------------------------------------------------------------------------

  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const mutation: MutationEnvelope = { mutation_id: uuid7(), name, args };
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({
        protocol_version: 1,
        workspace_id: fixture.workspace.id,
        client_id: uuid7(),
        mutations: [mutation],
      })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };
  const applied = async (result: Promise<MutationResultEntry>) =>
    expect(await result).toMatchObject({ status: 'applied' });

  // --- The tests --------------------------------------------------------------------------------------------------

  // The tests run in order and share state: the first one fills the sessions, the later ones continue from there
  // (the new projects, the removals), so a failure of an early test fails the ones after it.
  const sessions = {} as Record<Person, Session>;

  it('first sync: every organization row reaches exactly the people of its scope', async () => {
    for (const person of w) {
      sessions[person] = sessionOf(person);
      expectFixtureRows(person, fixture.workspace.id, await pull(sessions[person]));
    }
    for (const person of ['outsider', 'dual', 'xOnly'] as Person[]) {
      expectFixtureRows(person, workspaceX, await pull(sessionOf(person, workspaceX)));
    }
  });

  it('a member receives their teams’ projects, and a private one only as a project member (leak test)', async () => {
    await expectNoLeak(fixture, (viewer) => send({ viewer, cursor: null, teams: [], projects: [] }));
    const privateOfT = fixture.private.project.id;
    const first = async (person: Person) => (await pull(sessionOf(person))).answer;
    const projectIds = async (person: Person) => upserts(await first(person), 'project').map((c) => c.id);

    expect(await projectIds('teamMember')).toEqual(
      expect.arrayContaining([fixture.public.project.id, fixture.team.defaultProjectId]),
    );
    expect(await projectIds('teamMember')).not.toContain(privateOfT);
    expect(await projectIds('projectMember')).toContain(privateOfT);
    expect(await projectIds('ben')).toEqual(expect.arrayContaining([teamB.triage, teamB.privateProject]));
    expect(await projectIds('ben')).not.toContain(fixture.public.project.id);
    expect(await projectIds('nonMember')).toEqual([]);
    // The owner sees every project of the workspace without being listed (D20).
    expect(await projectIds('owner')).toEqual(
      expect.arrayContaining([privateOfT, teamB.privateProject, teamB.triage, fixture.public.project.id]),
    );
  });

  it('the members of a private project reach the people who see the project, and nobody else', async () => {
    const privateOfT = fixture.private.project.id;
    const membersOf = async (person: Person) =>
      upserts((await pull(sessionOf(person))).answer, 'project_member').filter((c) => c.row.project_id === privateOfT);
    expect((await membersOf('projectMember')).length).toBeGreaterThan(0);
    expect((await membersOf('owner')).length).toBeGreaterThan(0);
    for (const person of ['teamMember', 'ben', 'nonMember', 'dual'] as Person[]) {
      expect(await membersOf(person), person).toEqual([]);
    }
  });

  it('the user directory holds the people of the workspace only, with id, email, name and picture and nothing else', async () => {
    const inW = await pull(sessionOf('nonMember'));
    const directory = upserts(inW.answer, 'user');
    for (const person of w) {
      expect(
        directory.some((c) => c.id === people[person]),
        `${person} is in the directory of W`,
      ).toBe(true);
    }
    for (const entry of directory) {
      expect(Object.keys(entry.row).sort(), `directory entry ${entry.id}`).toEqual([
        'avatar_id',
        'email',
        'id',
        'name',
      ]);
    }
    // Nobody of workspace X is in W's directory, `dual` (who is in both) aside, and no email or name of theirs either.
    for (const person of ['outsider', 'xOnly'] as Person[]) {
      expect(inW.body).not.toContain(people[person]);
      expect(inW.body).not.toContain(names[person].email);
      expect(inW.body).not.toContain(names[person].name);
    }
    const inX = await pull(sessionOf('xOnly', workspaceX));
    for (const person of ['owner', 'teamMember', 'projectMember', 'ben', 'nonMember'] as Person[]) {
      expect(inX.body).not.toContain(people[person]);
      expect(inX.body).not.toContain(names[person].email);
    }
    expect(upserts(inX.answer, 'user').map((c) => c.id)).toEqual(
      expect.arrayContaining([people.outsider, people.dual, people.xOnly]),
    );
  });

  it('a new person of the workspace reaches its members’ directory on their next pull, and no other workspace’s', async () => {
    const newcomer = await createWorkspaceMember(database.db, { workspaceId: fixture.workspace.id });
    await database.db.transaction(async (tx) => {
      await changes.upsert(tx, 'user', newcomer.userId);
      await changes.upsert(tx, 'workspace_member', newcomer.id);
    });
    const x = sessionOf('xOnly', workspaceX);
    await pull(x);
    for (const person of w) {
      const pulled = await pull(sessions[person]);
      expect(
        upserts(pulled.answer, 'user').map((c) => c.id),
        person,
      ).toEqual([newcomer.userId]);
      expect(upserts(pulled.answer, 'workspace_member').map((c) => c.id)).toEqual([newcomer.id]);
    }
    expect((await pull(x)).body).not.toContain(newcomer.userId);
  });

  it('a project created by the owner reaches a team member on the next pull', async () => {
    const id = uuid7();
    await applied(
      run(people.owner, 'project.create', {
        id,
        team_id: fixture.team.id,
        name: 'Launch plan',
        prefix: 'LNCH',
        access: 'public',
      }),
    );
    const mine = await pull(sessions.teamMember);
    const got = upserts(mine.answer, 'project').find((c) => c.id === id);
    expect(got?.row).toMatchObject({
      id,
      workspace_id: fixture.workspace.id,
      team_id: fixture.team.id,
      name: 'Launch plan',
      prefix: 'LNCH',
      access: 'public',
    });
    // A visible project the client doesn't hold is a bootstrap of its own (sync-protocol.md, step 5), in a team held.
    expect(mine.answer.bootstrap).toEqual({ workspace: false, teams: [], projects: [id] });
    expect(sessions.teamMember.projects).toContain(id);
    expect(upserts((await pull(sessions.projectMember)).answer, 'project').map((c) => c.id)).toContain(id);

    // People outside the team never get it, whatever they hold.
    for (const person of ['ben', 'nonMember', 'dual'] as Person[]) {
      const pulled = await pull(sessions[person]);
      for (const marker of [id, 'Launch plan', 'LNCH']) expect(pulled.body, person).not.toContain(marker);
    }
    const stranger = await send({ ...sessionOf('outsider'), cursor: '0' });
    expect(stranger.status).toBe(404);
    expect(stranger.text).not.toContain(id);
  });

  it('a private project created with members reaches them and the owners, with the memberships, and nobody else', async () => {
    const id = uuid7();
    await applied(
      run(people.owner, 'project.create', {
        id,
        team_id: fixture.team.id,
        name: 'Quiet plan',
        prefix: 'QUIET',
        access: 'private',
        member_ids: [people.teamMember],
      }),
    );
    const listed = await pull(sessions.teamMember);
    expect(upserts(listed.answer, 'project').map((c) => c.id)).toContain(id);
    const memberships = upserts(listed.answer, 'project_member').filter((c) => c.row.project_id === id);
    expect(memberships.map((c) => c.row.user_id)).toEqual([people.teamMember]);
    expect(upserts((await pull(sessions.owner)).answer, 'project_member').map((c) => c.id)).toContain(
      memberships[0]?.id,
    );
    for (const person of ['projectMember', 'ben', 'nonMember', 'dual'] as Person[]) {
      const pulled = await pull(sessions[person]);
      for (const marker of [id, 'Quiet plan', 'QUIET', memberships[0]?.id as string]) {
        expect(pulled.body, person).not.toContain(marker);
      }
    }
  });

  it('a person added to the team gets its team, members and projects as a bootstrap, the private ones excepted', async () => {
    const before = await pull(sessions.nonMember);
    expect(before.answer.bootstrap.teams).toEqual([]);
    await applied(run(people.owner, 'team_member.add', { team_id: fixture.team.id, user_id: people.nonMember }));

    const pulled = await pull(sessions.nonMember);
    expect(pulled.answer.bootstrap.teams).toEqual([fixture.team.id]);
    expect(pulled.answer.bootstrap.projects).toContain(fixture.public.project.id);
    expect(pulled.answer.bootstrap.projects).not.toContain(fixture.private.project.id);
    expect(upserts(pulled.answer, 'team').map((c) => c.id)).toEqual([fixture.team.id]);
    expect(pulled.body).not.toContain(teamB.id);
    expect(pulled.body).not.toContain(fixture.private.project.id);
    expect(pulled.body).not.toContain('Quiet plan');
  });

  it('a person removed from the team has the team and its projects purged, and none of their rows follow', async () => {
    const privateOfT = fixture.private.project.id;
    await applied(run(people.owner, 'team_member.remove', { team_id: fixture.team.id, user_id: people.projectMember }));
    await applied(run(people.owner, 'team.rename', { team_id: fixture.team.id, name: 'Renamed after removal' }));

    const gone = await pull(sessions.projectMember);
    expect(gone.answer.purge.teams).toEqual([fixture.team.id]);
    expect(gone.answer.purge.projects).toEqual(expect.arrayContaining([privateOfT, fixture.public.project.id]));
    expect(gone.answer.bootstrap).toEqual({ workspace: false, teams: [], projects: [] });
    expect(gone.body).not.toContain('Renamed after removal');
    expect(sessions.projectMember.teams).toEqual([]);
    expect(sessions.projectMember.projects).toEqual([]);

    // The team stays with the others, and Ben's team was never touched.
    expect((await pull(sessions.teamMember)).body).toContain('Renamed after removal');
    expect((await pull(sessions.ben)).body).not.toContain('Renamed after removal');
  });

  it('a person removed from a private project has only that project purged', async () => {
    const ana = await createTeamMember(database.db, { teamId: teamB.id });
    await applied(run(people.owner, 'project_member.add', { project_id: teamB.privateProject, user_id: ana.userId }));
    const session = sessionOf('ben');
    await pull(session);
    expect(session.projects).toContain(teamB.privateProject);

    await applied(
      run(people.owner, 'project_member.remove', { project_id: teamB.privateProject, user_id: people.ben }),
    );
    await applied(run(people.owner, 'project.rename', { project_id: teamB.privateProject, name: 'Closed to Ben' }));
    const pulled = await pull(session);
    expect(pulled.answer.purge.projects).toEqual([teamB.privateProject]);
    expect(pulled.answer.purge.teams).toEqual([]);
    expect(session.teams).toEqual([teamB.id]);
    expect(pulled.body).not.toContain('Closed to Ben');
    expect(session.projects).toContain(teamB.triage);
  });
});
