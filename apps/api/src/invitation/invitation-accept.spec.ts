import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  acceptInvitationResultSchema,
  apiErrorSchema,
  invitationLookupResultSchema,
  type PullResponse,
} from '@thrustq/shared';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { change, invitation, projectMember, teamMember, user, workspaceMember } from '../database/schema.js';
import { PermissionService } from '../permission/permission.service.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createInvitation,
  createIssue,
  createProject,
  createTeam,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { lastSignInEmail } from '../test/mail.js';
import { createInvitationToken, hashInvitationToken } from './invitation-token.js';

// F3 through real endpoints: the public lookup, every state of accepting, the memberships it writes, the leak test
// and the races (two accepts of one link, the same person in two workspaces, accepting while revoking or creating a
// workspace).

const cookieName = '__Host-thrustq_session';
const DAY = 24 * 3600 * 1000;

describe.runIf(hasTestDatabase)('accepting invitations', { timeout: 60_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let permissions: PermissionService;
  const allowlisted = 'creator@example.test';

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      PUBLIC_APP_URL: 'https://app.thrustq.test',
      SIGN_IN_CODE_SECRET: 'test-only-sign-in-code-secret-0123456789',
      SIGN_IN_ALLOWLIST: allowlisted,
      SIGN_IN_EMAIL_INTERVAL_SECONDS: '0',
      SIGN_IN_EMAIL_LIMIT: '1000',
      SIGN_IN_IP_LIMIT: '1000',
      SIGN_IN_CONFIRM_IP_LIMIT: '1000',
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    permissions = app.get(PermissionService, { strict: false });
    // Someone else is the first user, so the first-user rule doesn't let anyone in.
    await createUser(database.db, { email: 'first@example.test' });
  });

  afterAll(() => app?.close());

  const http = () => request(app.getHttpServer());
  const accept = (userId: string, token: string) =>
    http().post('/api/invitations/accept').set(TEST_USER_HEADER, userId).send({ token });
  const lookup = (token: string, userId?: string) => {
    const call = http().post('/api/invitations/lookup');
    return (userId ? call.set(TEST_USER_HEADER, userId) : call).send({ token });
  };

  /** A workspace: an owner, a team (with its Triage project), a public and a private project in it. */
  async function setup() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const team = await createTeam(database.db, { workspaceId });
    const publicProject = await createProject(database.db, { teamId: team.id, access: 'public' });
    const privateProject = await createProject(database.db, { teamId: team.id, access: 'private' });
    return { workspaceId, owner, team, publicProject, privateProject };
  }
  type Setup = Awaited<ReturnType<typeof setup>>;

  type Scope = { teamId?: string; projectId?: string };
  /** A link invitation to a scope of `s`, and its token. */
  async function link(s: Setup, scope: Scope = {}, overrides: Parameters<typeof createInvitation>[1] = {}) {
    const token = createInvitationToken();
    const created = await createInvitation(database.db, {
      kind: 'link',
      tokenHash: hashInvitationToken(token),
      workspaceId: s.workspaceId,
      invitedById: s.owner,
      teamId: scope.projectId ? s.team.id : (scope.teamId ?? null),
      projectId: scope.projectId ?? null,
      ...overrides,
    });
    return { token, created };
  }

  /** An email invitation to `email`, with a token as the worker makes it. */
  async function email(
    s: Setup,
    address: string,
    scope: Scope = {},
    overrides: Parameters<typeof createInvitation>[1] = {},
  ) {
    const token = createInvitationToken();
    const created = await createInvitation(database.db, {
      kind: 'email',
      email: address,
      tokenHash: hashInvitationToken(token),
      workspaceId: s.workspaceId,
      invitedById: s.owner,
      teamId: scope.projectId ? s.team.id : (scope.teamId ?? null),
      projectId: scope.projectId ?? null,
      ...overrides,
    });
    return { token, created };
  }

  const row = async (id: string) => (await database.db.select().from(invitation).where(eq(invitation.id, id)))[0];
  const emailOf = async (userId: string) =>
    (await database.db.select({ email: user.email }).from(user).where(eq(user.id, userId)))[0]?.email ?? '';
  const memberships = async (userId: string) => ({
    workspaces: await database.db.select().from(workspaceMember).where(eq(workspaceMember.userId, userId)),
    teams: await database.db.select().from(teamMember).where(eq(teamMember.userId, userId)),
    projects: await database.db.select().from(projectMember).where(eq(projectMember.userId, userId)),
  });
  const nothing = { workspaces: [], teams: [], projects: [] };

  describe('looking up a token', () => {
    it('shows the inviter, workspace, role, team and project to anyone who has the token', async () => {
      const s = await setup();
      await database.db.update(user).set({ name: 'Olivia Owner' }).where(eq(user.id, s.owner));
      const { token, created } = await link(s, { projectId: s.privateProject.id });
      const response = await lookup(token).expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      const result = invitationLookupResultSchema.parse(response.body);
      expect(result.status).toBe('pending');
      expect(result).toMatchObject({
        invitation: {
          kind: 'link',
          role: 'member',
          emailHint: null,
          invitedBy: { name: 'Olivia Owner', email: await emailOf(s.owner) },
          team: { id: s.team.id, name: s.team.name },
          project: { id: s.privateProject.id, name: s.privateProject.name, prefix: s.privateProject.prefix },
        },
      });
      const [workspace] = (
        await database.db.execute<{ name: string; slug: string }>(
          sql`select name, slug from workspace where id = ${s.workspaceId}`,
        )
      ).rows;
      expect(result.status === 'pending' && result.invitation.workspace).toEqual({
        id: s.workspaceId,
        name: workspace?.name,
        slug: workspace?.slug,
      });
      // A lookup changes nothing.
      expect(await row(created.id)).toMatchObject({ acceptedAt: null, acceptedById: null });
    });

    it('shows a workspace invitation without team or project, and only a hint of the address of an email one', async () => {
      const s = await setup();
      const { token } = await email(s, 'nikodem@example.test');
      const response = await lookup(token).expect(200);
      expect(response.body).toMatchObject({
        status: 'pending',
        invitation: { kind: 'email', team: null, project: null, emailHint: 'n***@example.test' },
      });
      expect(JSON.stringify(response.body)).not.toContain('nikodem@example.test');
    });

    it.each([
      ['used', { acceptedAt: new Date() }],
      ['revoked', { revokedAt: new Date() }],
      ['expired', { expiresAt: new Date(Date.now() - DAY) }],
    ] as const)('says only that the invitation is %s', async (status, overrides) => {
      const s = await setup();
      const { token } = await link(s, {}, overrides);
      const response = await lookup(token).expect(200);
      expect(response.body).toEqual({ status });
    });

    it('says used for an accepted invitation that was also revoked or expired, revoked for a revoked expired one', async () => {
      const s = await setup();
      const expired = new Date(Date.now() - DAY);
      const used = await link(s, {}, { acceptedAt: new Date(), revokedAt: new Date(), expiresAt: expired });
      const revoked = await link(s, {}, { revokedAt: new Date(), expiresAt: expired });
      await lookup(used.token).expect(200, { status: 'used' });
      await lookup(revoked.token).expect(200, { status: 'revoked' });
    });

    it('is not found for an unknown token, and a bad request for one that is not a token', async () => {
      const response = await lookup(createInvitationToken()).expect(404);
      expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
      await lookup('short').expect(400);
      await http().post('/api/invitations/lookup').send({}).expect(400);
    });

    it('does not find an email invitation by the hash of an old token', async () => {
      const s = await setup();
      const { token, created } = await email(s, 'someone@example.test');
      // A resend clears the hash until the worker makes the new token.
      await database.db.update(invitation).set({ tokenHash: null }).where(eq(invitation.id, created.id));
      await lookup(token).expect(404);
    });

    it('says wrong_account or pending to a signed-in person, in another workspace or not', async () => {
      const s = await setup();
      const invited = await email(s, 'right@example.test');
      const wrong = await createUser(database.db);
      const busy = (await createWorkspaceMember(database.db)).userId;
      const stranger = await createUser(database.db, { email: 'right@example.test' });

      expect(invitationLookupResultSchema.parse((await lookup(invited.token, wrong.id)).body).status).toBe(
        'wrong_account',
      );
      await lookup(invited.token)
        .expect(200)
        .expect((r) => expect(r.body.status).toBe('pending'));
      const open = await link(s);
      expect((await lookup(open.token, busy).expect(200)).body).toMatchObject({
        status: 'pending',
        invitation: { workspace: { id: s.workspaceId } },
      });
      await lookup(invited.token, stranger.id)
        .expect(200)
        .expect((r) => expect(r.body.status).toBe('pending'));
    });

    it('says revoked to a signed-in person who is in another workspace', async () => {
      const s = await setup();
      const busy = (await createWorkspaceMember(database.db)).userId;
      const { token } = await link(s, {}, { revokedAt: new Date() });
      await lookup(token, busy).expect(200, { status: 'revoked' });
    });
  });

  describe('accepting', () => {
    it('needs a session, and an unknown token is not found', async () => {
      const s = await setup();
      const { token } = await link(s);
      await http().post('/api/invitations/accept').send({ token }).expect(401);
      const person = await createUser(database.db);
      await accept(person.id, createInvitationToken()).expect(404);
      await accept(person.id, 'short').expect(400);
      expect((await row((await link(s)).created.id))?.acceptedAt).toBeNull();
    });

    it('joins the workspace only for a workspace invitation, as a member who sees nothing yet', async () => {
      const s = await setup();
      const person = await createUser(database.db);
      const { token, created } = await link(s);
      const response = await accept(person.id, token).expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(acceptInvitationResultSchema.parse(response.body)).toMatchObject({
        status: 'accepted',
        workspace: { id: s.workspaceId },
        teamId: null,
        projectId: null,
      });
      const joined = await memberships(person.id);
      expect(joined.workspaces).toHaveLength(1);
      expect(joined.workspaces[0]).toMatchObject({ workspaceId: s.workspaceId, role: 'member', removedAt: null });
      expect(joined.teams).toEqual([]);
      expect(joined.projects).toEqual([]);
      expect(
        await permissions.visibleProjectIds(database.db, { userId: person.id, workspaceId: s.workspaceId }),
      ).toEqual([]);
      expect(await row(created.id)).toMatchObject({ acceptedById: person.id });
      expect((await row(created.id))?.acceptedAt).not.toBeNull();
    });

    it('joins the workspace and the team for a team invitation, who then sees the team and its public projects', async () => {
      const s = await setup();
      const person = await createUser(database.db);
      const { token } = await link(s, { teamId: s.team.id });
      const response = await accept(person.id, token).expect(200);
      expect(response.body).toEqual({
        status: 'accepted',
        workspace: expect.objectContaining({ id: s.workspaceId }),
        teamId: s.team.id,
        // The team's Triage project, always public.
        projectId: s.team.defaultProjectId,
      });
      const joined = await memberships(person.id);
      expect(joined.workspaces).toHaveLength(1);
      expect(joined.teams.map((m) => m.teamId)).toEqual([s.team.id]);
      expect(joined.projects).toEqual([]);
      const actor = { userId: person.id, workspaceId: s.workspaceId };
      expect(await permissions.visibleProjectIds(database.db, actor)).toEqual(
        [s.team.defaultProjectId, s.publicProject.id].sort(),
      );
    });

    it('joins the workspace, the team and a private project for a project invitation', async () => {
      const s = await setup();
      const person = await createUser(database.db);
      const { token } = await link(s, { projectId: s.privateProject.id });
      const response = await accept(person.id, token).expect(200);
      expect(response.body).toMatchObject({ status: 'accepted', teamId: s.team.id, projectId: s.privateProject.id });
      const joined = await memberships(person.id);
      expect(joined.teams.map((m) => m.teamId)).toEqual([s.team.id]);
      expect(joined.projects.map((m) => m.projectId)).toEqual([s.privateProject.id]);
    });

    it('writes no member row for a public project (D20), and the person still sees it', async () => {
      const s = await setup();
      const person = await createUser(database.db);
      const { token } = await link(s, { projectId: s.publicProject.id });
      const response = await accept(person.id, token).expect(200);
      expect(response.body).toMatchObject({ status: 'accepted', teamId: s.team.id, projectId: s.publicProject.id });
      expect((await memberships(person.id)).projects).toEqual([]);
      expect(
        await permissions.canSeeProject(
          database.db,
          { userId: person.id, workspaceId: s.workspaceId },
          s.publicProject.id,
        ),
      ).toBe(true);
    });

    it('writes the changes of what was added, so the next pull delivers them', async () => {
      const s = await setup();
      const person = await createUser(database.db);
      const before = (await database.db.select().from(change).where(eq(change.workspaceId, s.workspaceId))).length;
      await accept(person.id, (await link(s, { projectId: s.privateProject.id })).token).expect(200);
      const written = (await database.db.select().from(change).where(eq(change.workspaceId, s.workspaceId))).slice(
        before,
      );
      expect(written.map((c) => c.entity).sort()).toEqual([
        'project_member',
        'team_member',
        'user',
        'workspace_member',
      ]);
      expect(written.every((c) => c.op === 'upsert')).toBe(true);
    });

    it('accepts an email invitation for the invited address, whatever the case it was typed in', async () => {
      const s = await setup();
      const person = await createUser(database.db, { email: 'invited-person@example.test' });
      const { token, created } = await email(s, 'invited-person@example.test', { teamId: s.team.id });
      await accept(person.id, token)
        .expect(200)
        .expect((r) => expect(r.body.status).toBe('accepted'));
      expect(await row(created.id)).toMatchObject({ acceptedById: person.id });
    });

    it('answers wrong_account for another address and leaves the invitation for the right one', async () => {
      const s = await setup();
      const wrong = await createUser(database.db);
      const right = await createUser(database.db, { email: 'right-person@example.test' });
      const { token, created } = await email(s, 'right-person@example.test', { teamId: s.team.id });
      await accept(wrong.id, token).expect(200, { status: 'wrong_account' });
      expect(await memberships(wrong.id)).toEqual(nothing);
      expect((await row(created.id))?.acceptedAt).toBeNull();
      await accept(right.id, token)
        .expect(200)
        .expect((r) => expect(r.body.status).toBe('accepted'));
    });

    it.each([
      ['expired', { expiresAt: new Date(Date.now() - DAY) }],
      ['revoked', { revokedAt: new Date() }],
      ['used', { acceptedAt: new Date() }],
    ] as const)('answers %s, for a link and for an email, and adds nothing', async (status, overrides) => {
      const s = await setup();
      const person = await createUser(database.db, { email: `person-${status}@example.test` });
      for (const make of [
        () => link(s, { projectId: s.privateProject.id }, overrides),
        () => email(s, `person-${status}@example.test`, { projectId: s.privateProject.id }, overrides),
      ]) {
        const { token } = await make();
        await accept(person.id, token).expect(200, { status });
      }
      expect(await memberships(person.id)).toEqual(nothing);
    });

    it('lets a link be used by one person: the next one gets used, and so does the first one again', async () => {
      const s = await setup();
      const [first, second] = [await createUser(database.db), await createUser(database.db)];
      const { token } = await link(s, { teamId: s.team.id });
      await accept(first.id, token)
        .expect(200)
        .expect((r) => expect(r.body.status).toBe('accepted'));
      await accept(second.id, token).expect(200, { status: 'used' });
      await accept(first.id, token).expect(200, { status: 'used' });
      expect(await memberships(second.id)).toEqual(nothing);
      await lookup(token).expect(200, { status: 'used' });
    });

    it('can no longer be revoked once accepted', async () => {
      const s = await setup();
      const { token, created } = await link(s);
      await accept((await createUser(database.db)).id, token).expect(200);
      await http().delete(`/api/invitations/${created.id}`).set(TEST_USER_HEADER, s.owner).expect(409);
    });

    it('lets a member of another workspace into a second one, and leaves the first as it was (#716)', async () => {
      const s = await setup();
      const other = await createWorkspaceMember(database.db);
      const { token, created } = await link(s, { teamId: s.team.id });
      await accept(other.userId, token)
        .expect(200)
        .expect((r) => expect(r.body.status).toBe('accepted'));
      const joined = await memberships(other.userId);
      expect(joined.workspaces.map((m) => m.workspaceId).sort()).toEqual([other.workspaceId, s.workspaceId].sort());
      expect(joined.workspaces.find((m) => m.workspaceId === other.workspaceId)).toMatchObject({
        id: other.id,
        role: other.role,
        removedAt: null,
      });
      expect(joined.teams.map((m) => m.teamId)).toEqual([s.team.id]);
      expect(await row(created.id)).toMatchObject({ acceptedById: other.userId });
    });

    it('answers wrong_account to a member of another workspace with another address', async () => {
      const s = await setup();
      const other = await createWorkspaceMember(database.db);
      const { token } = await email(s, 'someone-else@example.test');
      await accept(other.userId, token).expect(200, { status: 'wrong_account' });
    });

    it('does not change the role of someone already in the workspace, and adds the team', async () => {
      const s = await setup();
      const { token } = await link(s, { teamId: s.team.id });
      await accept(s.owner, token)
        .expect(200)
        .expect((r) => expect(r.body.status).toBe('accepted'));
      const joined = await memberships(s.owner);
      expect(joined.workspaces).toHaveLength(1);
      expect(joined.workspaces[0]).toMatchObject({ role: 'owner', removedAt: null });
      expect(joined.teams.map((m) => m.teamId)).toEqual([s.team.id]);
    });

    it('goes straight to the scope for someone who is already in the team and project', async () => {
      const s = await setup();
      const person = await createUser(database.db);
      await accept(person.id, (await link(s, { projectId: s.privateProject.id })).token).expect(200);
      const again = await link(s, { projectId: s.privateProject.id });
      await accept(person.id, again.token)
        .expect(200)
        .expect((r) => expect(r.body).toMatchObject({ status: 'accepted', projectId: s.privateProject.id }));
      const joined = await memberships(person.id);
      expect([joined.workspaces.length, joined.teams.length, joined.projects.length]).toEqual([1, 1, 1]);
    });

    it('joins a former member again as a member, on the same row', async () => {
      const s = await setup();
      const former = await createWorkspaceMember(database.db, { workspaceId: s.workspaceId, role: 'owner' });
      await database.db.update(workspaceMember).set({ removedAt: new Date() }).where(eq(workspaceMember.id, former.id));
      await accept(former.userId, (await link(s)).token).expect(200);
      const joined = await memberships(former.userId);
      expect(joined.workspaces).toHaveLength(1);
      expect(joined.workspaces[0]).toMatchObject({ id: former.id, role: 'member', removedAt: null });
    });
  });

  describe('the leak test', () => {
    /** Two teams with a public and a private project each, an issue in every project, and a second private project. */
    async function leakSetup() {
      const s = await setup();
      const second = await createProject(database.db, { teamId: s.team.id, access: 'private' });
      const other = await createTeam(database.db, { workspaceId: s.workspaceId });
      const otherPublic = await createProject(database.db, { teamId: other.id, access: 'public' });
      const otherPrivate = await createProject(database.db, { teamId: other.id, access: 'private' });
      const all = {
        triage: { id: s.team.defaultProjectId },
        public: s.publicProject,
        invitedPrivate: s.privateProject,
        secondPrivate: second,
        otherTriage: { id: other.defaultProjectId },
        otherPublic,
        otherPrivate,
      };
      const issues: Record<string, { id: string; title: string }> = {};
      for (const [name, project] of Object.entries(all)) {
        issues[name] = await createIssue(database.db, {
          projectId: project.id,
          creatorId: s.owner,
          title: `Secret ${name} issue`,
        });
      }
      return { ...s, all, issues, other, second };
    }

    async function firstPull(userId: string, workspaceId: string) {
      const response = await http()
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, userId)
        .send({ protocol_version: 1, workspace_id: workspaceId, cursor: null, held: { teams: [], projects: [] } })
        .expect(200);
      return response.body as PullResponse;
    }

    it.each([
      ['a private project', 'invitedPrivate', ['triage', 'public', 'invitedPrivate']],
      ['a public project', 'public', ['triage', 'public']],
    ] as const)("gives access to exactly %s, its team's public projects and nothing else", async (_, invited, sees) => {
      const f = await leakSetup();
      const person = await createUser(database.db);
      const projectId = f.all[invited].id;
      const { token } = await link(f, { projectId });
      await accept(person.id, token)
        .expect(200)
        .expect((r) => expect(r.body.status).toBe('accepted'));

      const actor = { userId: person.id, workspaceId: f.workspaceId };
      const allowed = sees.map((name) => f.all[name].id).sort();
      expect(await permissions.visibleProjectIds(database.db, actor)).toEqual(allowed);
      expect(await permissions.visibleTeamIds(database.db, actor)).toEqual([f.team.id]);
      for (const [name, project] of Object.entries(f.all)) {
        const may = (sees as readonly string[]).includes(name);
        expect(await permissions.canSeeProject(database.db, actor, project.id), `project ${name}`).toBe(may);
        expect(await permissions.canSeeIssue(database.db, actor, f.issues[name]?.id ?? ''), `issue of ${name}`).toBe(
          may,
        );
      }
      expect(await permissions.canSeeTeam(database.db, actor, f.other.id)).toBe(false);

      // And what the first pull delivers: nothing of the others, anywhere in the body.
      const body = JSON.stringify(await firstPull(person.id, f.workspaceId));
      for (const [name, project] of Object.entries(f.all)) {
        const may = (sees as readonly string[]).includes(name);
        const issue = f.issues[name];
        expect(body.includes(project.id), `project ${name} in the pull`).toBe(may);
        expect(body.includes(issue?.id ?? ''), `issue of ${name} in the pull`).toBe(may);
        expect(body.includes(issue?.title ?? ''), `title of ${name} in the pull`).toBe(may);
      }
      expect(body.includes(f.other.id)).toBe(false);
      expect(body.includes(f.other.name)).toBe(false);
    });

    it('gives a team invitation the team and its public projects only', async () => {
      const f = await leakSetup();
      const person = await createUser(database.db);
      await accept(person.id, (await link(f, { teamId: f.team.id })).token).expect(200);
      const actor = { userId: person.id, workspaceId: f.workspaceId };
      expect(await permissions.visibleProjectIds(database.db, actor)).toEqual(
        [f.all.triage.id, f.all.public.id].sort(),
      );
    });

    it('gives a workspace invitation nothing to see', async () => {
      const f = await leakSetup();
      const person = await createUser(database.db);
      await accept(person.id, (await link(f)).token).expect(200);
      const actor = { userId: person.id, workspaceId: f.workspaceId };
      expect(await permissions.visibleProjectIds(database.db, actor)).toEqual([]);
      expect(await permissions.visibleTeamIds(database.db, actor)).toEqual([]);
      const body = JSON.stringify(await firstPull(person.id, f.workspaceId));
      for (const issue of Object.values(f.issues)) expect(body.includes(issue.title)).toBe(false);
    });

    it('gives nothing in another workspace, which the person can not even ask for', async () => {
      const f = await leakSetup();
      const elsewhere = await setup();
      const person = await createUser(database.db);
      await accept(person.id, (await link(f, { projectId: f.all.invitedPrivate.id })).token).expect(200);
      expect(
        await permissions.canSeeProject(
          database.db,
          { userId: person.id, workspaceId: elsewhere.workspaceId },
          elsewhere.publicProject.id,
        ),
      ).toBe(false);
      await http()
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, person.id)
        .send({
          protocol_version: 1,
          workspace_id: elsewhere.workspaceId,
          cursor: null,
          held: { teams: [], projects: [] },
        })
        .expect(404);
    });
  });

  describe('parallel accepts', () => {
    it('create one membership when several people accept one link at the same time', async () => {
      for (let round = 0; round < 3; round++) {
        const s = await setup();
        const people = await Promise.all(Array.from({ length: 6 }, () => createUser(database.db)));
        const { token, created } = await link(s, { projectId: s.privateProject.id });
        const responses = await Promise.all(people.map((person) => accept(person.id, token)));
        const statuses = responses.map((r) => r.body.status as string);
        expect(statuses.filter((status) => status === 'accepted')).toHaveLength(1);
        expect(statuses.filter((status) => status === 'used')).toHaveLength(5);

        const members = await database.db
          .select()
          .from(workspaceMember)
          .where(eq(workspaceMember.workspaceId, s.workspaceId));
        const joined = members.filter((m) => people.some((p) => p.id === m.userId));
        expect(joined).toHaveLength(1);
        const winner = people[statuses.indexOf('accepted')];
        expect(joined[0]?.userId).toBe(winner?.id);
        expect(await row(created.id)).toMatchObject({ acceptedById: winner?.id });
        const everyone = await Promise.all(people.map((person) => memberships(person.id)));
        expect(everyone.flatMap((m) => m.teams)).toHaveLength(1);
        expect(everyone.flatMap((m) => m.projects)).toHaveLength(1);
      }
    });

    it('lets one person into both workspaces when they accept invitations of two at the same time', async () => {
      const [a, b] = [await setup(), await setup()];
      const person = await createUser(database.db);
      const first = await link(a, { teamId: a.team.id });
      const second = await link(b, { teamId: b.team.id });
      const responses = await Promise.all([accept(person.id, first.token), accept(person.id, second.token)]);
      expect(responses.map((r) => r.body.status as string)).toEqual(['accepted', 'accepted']);
      const joined = await memberships(person.id);
      expect(joined.workspaces.map((m) => m.workspaceId).sort()).toEqual([a.workspaceId, b.workspaceId].sort());
      expect(joined.teams.map((m) => m.teamId).sort()).toEqual([a.team.id, b.team.id].sort());
    });

    it('makes one membership when a person accepts two invitations of one workspace at the same time', async () => {
      for (let round = 0; round < 3; round++) {
        const s = await setup();
        const person = await createUser(database.db);
        const first = await link(s, { teamId: s.team.id });
        const second = await link(s, { projectId: s.privateProject.id });
        const responses = await Promise.all([accept(person.id, first.token), accept(person.id, second.token)]);
        expect(responses.map((r) => r.body.status as string)).toEqual(['accepted', 'accepted']);
        const joined = await memberships(person.id);
        expect([joined.workspaces.length, joined.teams.length, joined.projects.length]).toEqual([1, 1, 1]);
      }
    });

    it('never both accepts and revokes one invitation', async () => {
      for (let round = 0; round < 4; round++) {
        const s = await setup();
        const person = await createUser(database.db);
        const { token, created } = await link(s);
        const [accepted, revoked] = await Promise.all([
          accept(person.id, token),
          http().delete(`/api/invitations/${created.id}`).set(TEST_USER_HEADER, s.owner),
        ]);
        const stored = await row(created.id);
        const members = (await memberships(person.id)).workspaces;
        if (accepted.body.status === 'accepted') {
          expect(revoked.status).toBe(409);
          expect(stored?.revokedAt).toBeNull();
          expect(members).toHaveLength(1);
        } else {
          expect(accepted.body.status).toBe('revoked');
          expect(revoked.status).toBe(200);
          expect(stored?.acceptedAt).toBeNull();
          expect(members).toEqual([]);
        }
      }
    });

    it('does both when an allowlisted person accepts an invitation while creating a workspace of their own', async () => {
      for (let round = 0; round < 3; round++) {
        const s = await setup();
        const person = await createUser(database.db, { email: `creator-${round}-${allowlisted}` });
        // The allowlist holds one address; make the person the one on it by taking its address in turn.
        await database.db.update(user).set({ email: allowlisted }).where(eq(user.id, person.id));
        const { token } = await link(s);
        const [accepted, made] = await Promise.all([
          accept(person.id, token),
          http()
            .post('/api/workspaces')
            .set(TEST_USER_HEADER, person.id)
            .send({ name: `Mine ${round}` }),
        ]);
        expect([accepted.body.status, made.status]).toEqual(['accepted', 201]);
        const current = await database.db
          .select()
          .from(workspaceMember)
          .where(and(eq(workspaceMember.userId, person.id), sql`${workspaceMember.removedAt} is null`));
        expect(current).toHaveLength(2);
        // The next round needs the address again.
        await database.db
          .update(user)
          .set({ email: `used-${round}-${allowlisted}` })
          .where(eq(user.id, person.id));
      }
    });
  });

  describe('through sign-in', () => {
    async function signInWithLink(token: string, address: string) {
      await http()
        .post('/api/auth/sign-in')
        .send({ email: address, invitationToken: token })
        .expect(200, { status: 'email_sent' });
      const { link: emailed } = lastSignInEmail(app, address);
      const signedIn = await http()
        .post('/api/auth/sign-in/confirm')
        .send({ token: new URL(emailed).hash.replace('#token=', '') })
        .expect(200);
      expect(signedIn.body.status).toBe('signed_in');
      const cookie = ([] as string[])
        .concat(signedIn.headers['set-cookie'] ?? [])
        .find((c) => c.startsWith(cookieName))
        ?.split(';')[0];
      expect(cookie).toBeTruthy();
      return cookie ?? '';
    }

    it('lets two people sign in with one link, and only the first one to accept gets the membership', async () => {
      const s = await setup();
      const { token } = await link(s, { teamId: s.team.id });
      const [firstCookie, secondCookie] = [
        await signInWithLink(token, 'first-invitee@example.test'),
        await signInWithLink(token, 'second-invitee@example.test'),
      ];

      const lookedUp = await http()
        .post('/api/invitations/lookup')
        .set('Cookie', secondCookie)
        .send({ token })
        .expect(200);
      expect(lookedUp.body.status).toBe('pending');
      const first = await http().post('/api/invitations/accept').set('Cookie', firstCookie).send({ token }).expect(200);
      expect(first.body).toMatchObject({ status: 'accepted', teamId: s.team.id });
      const second = await http()
        .post('/api/invitations/accept')
        .set('Cookie', secondCookie)
        .send({ token })
        .expect(200);
      expect(second.body).toEqual({ status: 'used' });

      const me = await http().get('/api/auth/me').set('Cookie', firstCookie).expect(200);
      expect(me.body.workspace).toMatchObject({ id: s.workspaceId, role: 'member' });
      const secondMe = await http().get('/api/auth/me').set('Cookie', secondCookie).expect(200);
      expect(secondMe.body.workspace).toBeNull();
    });
  });

  describe('the role of the invitation (#700)', () => {
    const roleOf = async (workspaceId: string, userId: string) =>
      (
        await database.db
          .select({ role: workspaceMember.role, removedAt: workspaceMember.removedAt })
          .from(workspaceMember)
          .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, userId)))
      )[0];
    const invitee = async () => {
      const created = await createUser(database.db);
      return { id: created.id, email: created.email };
    };

    it('makes a new person an owner through an owner’s email invitation, and says so on the lookup', async () => {
      const s = await setup();
      const person = await invitee();
      const { token } = await email(s, person.email, {}, { role: 'owner' });
      const seen = invitationLookupResultSchema.parse((await lookup(token, person.id)).body);
      expect(seen).toMatchObject({ status: 'pending', invitation: { role: 'owner' } });
      expect((await accept(person.id, token)).body.status).toBe('accepted');
      expect(await roleOf(s.workspaceId, person.id)).toEqual({ role: 'owner', removedAt: null });
    });

    it('gives a former member the invitation’s role, never the one they had', async () => {
      const s = await setup();
      for (const [before, invited] of [
        ['owner', 'member'],
        ['member', 'owner'],
      ] as const) {
        const person = await invitee();
        await createWorkspaceMember(database.db, {
          workspaceId: s.workspaceId,
          userId: person.id,
          role: before,
          removedAt: new Date(Date.now() - DAY),
        });
        const { token } = await email(s, person.email, {}, { role: invited });
        expect((await accept(person.id, token)).body.status).toBe('accepted');
        expect(await roleOf(s.workspaceId, person.id)).toEqual({ role: invited, removedAt: null });
      }
    });

    it('never changes a current member’s role', async () => {
      const s = await setup();
      const person = await invitee();
      await createWorkspaceMember(database.db, { workspaceId: s.workspaceId, userId: person.id, role: 'member' });
      const { token } = await email(s, person.email, { teamId: s.team.id }, { role: 'owner' });
      expect((await accept(person.id, token)).body.status).toBe('accepted');
      expect(await roleOf(s.workspaceId, person.id)).toEqual({ role: 'member', removedAt: null });
    });

    it('gives nothing through an owner invitation whose sender is no longer an owner', async () => {
      const s = await setup();
      const person = await invitee();
      const sender = (await createWorkspaceMember(database.db, { workspaceId: s.workspaceId, role: 'member' })).userId;
      const { token } = await email(s, person.email, {}, { role: 'owner', invitedById: sender });
      expect((await accept(person.id, token)).body.status).toBe('revoked');
      expect(await roleOf(s.workspaceId, person.id)).toBeUndefined();
    });

    it('can’t hold an owner role on a link: the database refuses the row', async () => {
      const s = await setup();
      await expect(link(s, {}, { role: 'owner' })).rejects.toThrow();
    });
  });
});
