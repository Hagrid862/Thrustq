import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, createdWorkspaceSchema, currentUserSchema, RESERVED_WORKSPACE_SLUGS } from '@thrustq/shared';
import { asc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp, openApiDocument } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { change, project, team, teamMember, workspace, workspaceCounter, workspaceMember } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser, createWorkspaceMember } from '../test/factories.js';

// `POST /api/workspaces` (F1, D17, #716). The tests run in order on one database: the first creates the first
// workspace, so "no workspace exists yet" holds only for it. The race of several first users is in
// `workspace-race.spec.ts`, on a database of its own.

const APP = 'https://thrustq.example.test';
const PATH = '/api/workspaces';
const ALLOWED = [
  'allowed@example.test',
  'allowed-too@example.test',
  'allowed-three@example.test',
  'twice@example.test',
];

describe.runIf(hasTestDatabase)('POST /api/workspaces', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      PUBLIC_APP_URL: APP,
      SIGN_IN_ALLOWLIST: ALLOWED.join(','),
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  const create = (userId: string | null, body: unknown, origin = APP) => {
    const call = request(app.getHttpServer()).post(PATH).set('Origin', origin);
    if (userId) call.set(TEST_USER_HEADER, userId);
    return call.send(body as object);
  };

  const me = async (userId: string) =>
    currentUserSchema.parse(
      (await request(app.getHttpServer()).get('/api/auth/me').set(TEST_USER_HEADER, userId).expect(200)).body,
    );

  const expectError = (response: request.Response, status: number, code: string) => {
    expect(response.status, JSON.stringify(response.body)).toBe(status);
    expect(apiErrorSchema.parse(response.body).code).toBe(code);
  };

  const workspaceCount = async () =>
    (await database.db.execute<{ n: number }>(sql`select count(*)::int as n from ${workspace}`)).rows[0]?.n;

  it('is in the OpenAPI contract with the shared schemas', () => {
    const operation = openApiDocument(app).paths[PATH]?.post;
    expect(operation?.requestBody).toBeDefined();
    expect(operation?.responses['201']).toBeDefined();
  });

  it('needs a session and the app origin', async () => {
    expectError(await create(null, { name: 'Acme' }), 401, 'unauthorized');
    const person = await createUser(database.db);
    expectError(await create(person.id, { name: 'Acme' }, 'https://evil.test'), 403, 'forbidden');
    expect(await workspaceCount()).toBe(0);
  });

  it('validates the body: name, reserved and malformed slugs, the prefix', async () => {
    const person = await createUser(database.db);
    for (const body of [
      {},
      { name: '   ' },
      { name: 'x'.repeat(81) },
      { name: 'Acme', slug: 'Acme' },
      { name: 'Acme', prefix: 'acm' },
      { name: 'Acme', role: 'owner' },
    ]) {
      expectError(await create(person.id, body), 400, 'validation_failed');
    }
    expect(await workspaceCount()).toBe(0);
  });

  it.each(RESERVED_WORKSPACE_SLUGS)('refuses the reserved slug %s', async (slug) => {
    const person = await createUser(database.db);
    expectError(await create(person.id, { name: 'Acme', slug }), 400, 'validation_failed');
    expect(await workspaceCount()).toBe(0);
  });

  it('gives an empty instance to the oldest account only, so deleting the one workspace opens it to nobody else', async () => {
    const late = await createUser(database.db);
    expect(await workspaceCount()).toBe(0);
    expect((await me(late.id)).canCreateWorkspace).toBe(false);
    expectError(await create(late.id, { name: 'Late' }), 403, 'forbidden');
  });

  it('lets the first user create the workspace: one owner, one team, one public Triage project, all in the log', async () => {
    // Older than the people the tests above made: the first account of the instance.
    const first = await createUser(database.db, { email: 'first@example.test', createdAt: new Date('2026-01-01') });
    expect((await me(first.id)).canCreateWorkspace).toBe(true);

    const response = await create(first.id, { name: ' Acme ' }).expect(201);
    expect(response.headers['cache-control']).toBe('no-store');
    const created = createdWorkspaceSchema.parse(response.body);
    expect(created).toMatchObject({
      workspace: { name: 'Acme', slug: 'acme', role: 'owner' },
      team: { name: 'Acme' },
      triageProject: { name: 'Triage', prefix: 'ACM' },
    });
    const workspaceId = created.workspace.id;

    const members = await database.db
      .select()
      .from(workspaceMember)
      .where(eq(workspaceMember.workspaceId, workspaceId));
    expect(members).toEqual([expect.objectContaining({ userId: first.id, role: 'owner', removedAt: null })]);
    const teams = await database.db.select().from(team).where(eq(team.workspaceId, workspaceId));
    expect(teams).toEqual([
      expect.objectContaining({ id: created.team.id, name: 'Acme', defaultProjectId: created.triageProject.id }),
    ]);
    const projects = await database.db.select().from(project).where(eq(project.workspaceId, workspaceId));
    expect(projects).toEqual([
      expect.objectContaining({
        id: created.triageProject.id,
        teamId: created.team.id,
        name: 'Triage',
        prefix: 'ACM',
        access: 'public',
        archivedAt: null,
      }),
    ]);
    const teamMembers = await database.db.select().from(teamMember).where(eq(teamMember.teamId, created.team.id));
    expect(teamMembers).toEqual([expect.objectContaining({ userId: first.id })]);

    // Every synced row is in the change log, in order, so the first pull delivers it.
    const log = await database.db
      .select({ seq: change.seq, entity: change.entity, entityId: change.entityId, op: change.op })
      .from(change)
      .where(eq(change.workspaceId, workspaceId))
      .orderBy(asc(change.seq));
    expect(log).toEqual([
      { seq: 1, entity: 'workspace', entityId: workspaceId, op: 'upsert' },
      { seq: 2, entity: 'user', entityId: first.id, op: 'upsert' },
      { seq: 3, entity: 'workspace_member', entityId: members[0]?.id, op: 'upsert' },
      { seq: 4, entity: 'team', entityId: created.team.id, op: 'upsert' },
      { seq: 5, entity: 'team_member', entityId: teamMembers[0]?.id, op: 'upsert' },
      // The eight default statuses of the first team.
      ...[6, 7, 8, 9, 10, 11, 12, 13].map((seq) => ({
        seq,
        entity: 'team_status',
        entityId: expect.any(String),
        op: 'upsert',
      })),
      { seq: 14, entity: 'project', entityId: created.triageProject.id, op: 'upsert' },
    ]);
    const [counter] = await database.db
      .select()
      .from(workspaceCounter)
      .where(eq(workspaceCounter.workspaceId, workspaceId));
    expect(counter?.lastSeq).toBe(14);

    const current = await me(first.id);
    expect(current.workspace).toMatchObject(created.workspace);
    expect(current.workspaces).toEqual([{ ...current.workspace, logoId: null }]);
    // The first account, and it owns a workspace: it may make more (#716).
    expect(current.canCreateWorkspace).toBe(true);
  });

  it('refuses a second user who is not on the allowlist, and writes nothing', async () => {
    const second = await createUser(database.db, { email: 'second@example.test' });
    expect((await me(second.id)).canCreateWorkspace).toBe(false);
    const before = await workspaceCount();
    const response = await create(second.id, { name: 'Second' });
    expectError(response, 403, 'forbidden');
    expect(response.body.message).toBe('Thrustq is invite-only for now. Ask someone to invite you.');
    expect(await workspaceCount()).toBe(before);
  });

  it('lets an allowlisted user create one while another exists, with a unique default slug', async () => {
    const allowed = await createUser(database.db, { email: ALLOWED[0] });
    expect((await me(allowed.id)).canCreateWorkspace).toBe(true);
    const created = createdWorkspaceSchema.parse((await create(allowed.id, { name: 'ACME!' }).expect(201)).body);
    // `acme` belongs to the first workspace.
    expect(created.workspace.slug).toBe('acme-2');
    expect(created.triageProject.prefix).toBe('ACM');
  });

  it('lets an allowlisted member of one workspace create more, and no other member or owner (#716)', async () => {
    const allowedMember = await createUser(database.db, { email: ALLOWED[1] });
    const joined = await createWorkspaceMember(database.db, { userId: allowedMember.id });
    expect((await me(allowedMember.id)).canCreateWorkspace).toBe(true);
    const created = createdWorkspaceSchema.parse(
      (await create(allowedMember.id, { name: 'Another' }).expect(201)).body,
    );
    const current = await me(allowedMember.id);
    expect(current.workspaces.map(({ id }) => id)).toEqual([joined.workspaceId, created.workspace.id]);
    // The first one they joined stays the one `workspace` names.
    expect(current.workspace?.id).toBe(joined.workspaceId);

    // An owner who is neither the first account nor allowlisted stays at what they have.
    const owner = await createWorkspaceMember(database.db, { role: 'owner' });
    const before = await workspaceCount();
    expect((await me(owner.userId)).canCreateWorkspace).toBe(false);
    expectError(await create(owner.userId, { name: 'Another' }), 403, 'forbidden');
    expect(await workspaceCount()).toBe(before);
  });

  it('refuses a former member who is not allowed', async () => {
    const former = await createWorkspaceMember(database.db, { removedAt: new Date() });
    // Not the first user and not allowlisted.
    expectError(await create(former.userId, { name: 'Former' }), 403, 'forbidden');
  });

  it('takes a chosen slug and prefix, and refuses a slug that is taken with the shared error body', async () => {
    const allowed = await createUser(database.db, { email: ALLOWED[2] });
    const taken = await create(allowed.id, { name: 'Taken', slug: 'acme' });
    expectError(taken, 409, 'conflict');
    expect(taken.body.message).toBe('This workspace address is taken');

    const created = createdWorkspaceSchema.parse(
      (await create(allowed.id, { name: 'Beta', slug: 'beta-team', prefix: 'BT' }).expect(201)).body,
    );
    expect(created.workspace.slug).toBe('beta-team');
    expect(created.triageProject.prefix).toBe('BT');
  });

  it('gives each of several creations the same person sends at once an address of its own', async () => {
    const person = await createUser(database.db, { email: ALLOWED[3] });
    const responses = await Promise.all([1, 2, 3].map(() => create(person.id, { name: 'Twice' })));
    expect(responses.map((response) => response.status)).toEqual([201, 201, 201]);
    const slugs = responses.map((response) => createdWorkspaceSchema.parse(response.body).workspace.slug);
    expect(slugs.sort()).toEqual(['twice', 'twice-2', 'twice-3']);
    const memberships = await database.db.select().from(workspaceMember).where(eq(workspaceMember.userId, person.id));
    expect(memberships).toHaveLength(3);
  });
});
