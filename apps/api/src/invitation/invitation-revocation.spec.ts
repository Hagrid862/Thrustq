import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { ApiTokenService } from '../auth/api-token.service.js';
import { CONFIG, loadConfig } from '../config/config.js';
import type { Transaction } from '../database/database.js';
import {
  invitation,
  projectMember,
  team,
  teamMember,
  user,
  workspaceCounter,
  workspaceMember,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createInvitation,
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { InvitationService } from './invitation.service.js';
import { createInvitationToken, hashInvitationToken } from './invitation-token.js';

// What a removal or a demotion does to pending invitations: the ones the person sent stop working, and a removal also
// takes back the ones addressed to them in that scope. Through the real endpoints, with the races forced.

let counter = 0;
const uuid7 = () => `0193f401-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

describe.runIf(hasTestDatabase)('invitations of a removed or demoted person', { timeout: 60_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      PUBLIC_APP_URL: 'https://app.thrustq.test',
      SIGN_IN_CODE_SECRET: 'test-only-sign-in-code-secret-0123456789',
      SIGN_IN_EMAIL_INTERVAL_SECONDS: '0',
      SIGN_IN_EMAIL_LIMIT: '1000',
      SIGN_IN_IP_LIMIT: '1000',
      JOBS_RUNNER: 'on',
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    // Someone else is the first user, so the first-user rule doesn't let anyone in.
    await createUser(database.db, { email: 'first@example.test' });
  });

  afterAll(() => app?.close());

  const http = () => request(app.getHttpServer());

  /** A workspace: two owners, a team with a private project, and a second team with a private project. */
  async function setup() {
    const db = database.db;
    const { id: workspaceId } = await createWorkspace(db);
    const owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    const other = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    const team = await createTeam(db, { workspaceId });
    const secret = await createProject(db, { teamId: team.id, access: 'private' });
    const secondTeam = await createTeam(db, { workspaceId });
    const secondSecret = await createProject(db, { teamId: secondTeam.id, access: 'private' });
    return { workspaceId, owner, other, team, secret, secondTeam, secondSecret };
  }
  type Setup = Awaited<ReturnType<typeof setup>>;

  /** A current member of the workspace, in both teams and both private projects, with their address. */
  async function teammate(s: Setup) {
    const db = database.db;
    const { userId } = await createWorkspaceMember(db, { workspaceId: s.workspaceId, role: 'member' });
    for (const teamId of [s.team.id, s.secondTeam.id]) await createTeamMember(db, { teamId, userId });
    for (const projectId of [s.secret.id, s.secondSecret.id]) await createProjectMember(db, { projectId, userId });
    return { userId, address: await emailOf(userId) };
  }

  type Scope = { teamId?: string; projectId?: string };
  /** A pending invitation with its token: by email to `address`, or a link when it is null. */
  async function invite(s: Setup, by: string, address: string | null, scope: Scope = {}) {
    const token = createInvitationToken();
    const { id } = await createInvitation(database.db, {
      ...(address === null ? { kind: 'link' as const } : { kind: 'email' as const, email: address }),
      tokenHash: hashInvitationToken(token),
      workspaceId: s.workspaceId,
      invitedById: by,
      teamId: scope.teamId ?? null,
      projectId: scope.projectId ?? null,
    });
    return { id, token };
  }

  let addresses = 0;
  const address = () => `revocation-${++addresses}@example.test`;
  const emailOf = async (userId: string) =>
    (await database.db.select({ email: user.email }).from(user).where(eq(user.id, userId)))[0]?.email ?? '';
  const revoked = async (...invitations: { id: string }[]) => {
    const rows = await database.db.select().from(invitation);
    return invitations.map(({ id }) => rows.find((row) => row.id === id)?.revokedAt != null);
  };
  const accept = async (userId: string, token: string) =>
    (await http().post('/api/invitations/accept').set(TEST_USER_HEADER, userId).send({ token }).expect(200)).body
      .status as string;

  const run = async (s: Setup, name: string, args: Record<string, unknown>, by = s.other) => {
    const response = await http()
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, by)
      .send({
        protocol_version: 1,
        workspace_id: s.workspaceId,
        client_id: uuid7(),
        mutations: [{ mutation_id: uuid7(), name, args }],
      })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };
  const removeFromWorkspace = (s: Setup, userId: string) => run(s, 'workspace_member.remove', { user_id: userId });
  const demote = (s: Setup, userId: string) => run(s, 'workspace_member.set_role', { user_id: userId, role: 'member' });
  const applied = (result: MutationResultEntry) => expect(result.status).toBe('applied');

  describe('a team turned private', () => {
    it('revokes the pending invitations for it, its projects and its sub-teams', async () => {
      const s = await setup();
      await database.db.update(team).set({ access: 'public' }).where(eq(team.id, s.team.id));
      const sub = await createTeam(database.db, { workspaceId: s.workspaceId, parentId: s.team.id, access: 'private' });
      const closed = [
        await invite(s, s.owner, null, { teamId: s.team.id }),
        await invite(s, s.owner, address(), { teamId: s.team.id }),
        await invite(s, s.owner, null, { teamId: s.team.id, projectId: s.secret.id }),
        await invite(s, s.owner, null, { teamId: sub.id }),
      ];
      const kept = [await invite(s, s.owner, null), await invite(s, s.owner, null, { teamId: s.secondTeam.id })];

      applied(await run(s, 'team.set_access', { team_id: s.team.id, access: 'private' }));

      expect(await revoked(...closed)).toEqual([true, true, true, true]);
      expect(await revoked(...kept)).toEqual([false, false]);
      const someone = await createUser(database.db, { email: address() });
      expect(await accept(someone.id, closed[0]?.token ?? '')).toBe('revoked');
      expect(await database.db.select().from(teamMember).where(eq(teamMember.userId, someone.id))).toEqual([]);
    });
  });

  describe('removing from the workspace', () => {
    it('ends the person’s API tokens for it, so joining again does not bring one back', async () => {
      const s = await setup();
      const elsewhere = await setup();
      const person = await teammate(s);
      await createWorkspaceMember(database.db, { workspaceId: elsewhere.workspaceId, userId: person.userId });
      const tokenFor = async (workspaceId: string) => {
        const input = { name: 'agent', scope: 'read_write', expiresInDays: 30 } as const;
        return (await app.get(ApiTokenService, { strict: false }).create(person.userId, input, workspaceId)).secret;
      };
      const ended = await tokenFor(s.workspaceId);
      const kept = await tokenFor(elsewhere.workspaceId);
      const me = (secret: string) => http().get('/api/auth/me').set('Authorization', `Bearer ${secret}`);
      await me(ended).expect(200);

      applied(await removeFromWorkspace(s, person.userId));
      const { token } = await invite(s, s.owner, person.address);
      expect(await accept(person.userId, token)).toBe('accepted');

      await me(ended).expect(401);
      await me(kept).expect(200);
    });

    it('revokes every pending invitation the person sent', async () => {
      const s = await setup();
      const sent = [
        await invite(s, s.owner, address()),
        await invite(s, s.owner, null, { teamId: s.team.id }),
        await invite(s, s.owner, null, { teamId: s.team.id, projectId: s.secret.id }),
      ];
      const kept = await invite(s, s.other, null);

      applied(await removeFromWorkspace(s, s.owner));

      expect(await revoked(...sent, kept)).toEqual([true, true, true, false]);
      expect(await accept((await createUser(database.db)).id, sent[1]?.token ?? '')).toBe('revoked');
    });

    it('revokes the invitations to their address in every scope', async () => {
      const s = await setup();
      const person = await teammate(s);
      const sent = [
        await invite(s, s.owner, person.address),
        await invite(s, s.owner, person.address, { teamId: s.team.id }),
        await invite(s, s.owner, person.address, { teamId: s.team.id, projectId: s.secret.id }),
      ];
      const kept = await invite(s, s.owner, address());
      const elsewhere = await setup();
      const foreign = await invite(elsewhere, elsewhere.owner, person.address);

      applied(await removeFromWorkspace(s, person.userId));

      expect(await revoked(...sent, kept, foreign)).toEqual([true, true, true, false, false]);
      for (const { token } of sent) expect(await accept(person.userId, token)).toBe('revoked');
      const [member] = await database.db
        .select()
        .from(workspaceMember)
        .where(eq(workspaceMember.userId, person.userId));
      expect(member?.removedAt).not.toBeNull();
    });
  });

  describe('a link invitation after a removal', () => {
    const lookup = async (userId: string, token: string) =>
      (await http().post('/api/invitations/lookup').set(TEST_USER_HEADER, userId).send({ token }).expect(200)).body
        .status as string;

    it('counts for them only when made after the removal, and stays for someone else', async () => {
      const s = await setup();
      const person = await teammate(s);
      const link = await invite(s, s.owner, null);

      applied(await removeFromWorkspace(s, person.userId));

      expect(await revoked(link)).toEqual([false]);
      expect(await lookup(person.userId, link.token)).toBe('revoked');
      expect(await accept(person.userId, link.token)).toBe('revoked');
      const someone = await createUser(database.db, { email: address() });
      expect(await accept(someone.id, link.token)).toBe('accepted');
    });

    it('lets them join with one made after the removal', async () => {
      const s = await setup();
      const person = await teammate(s);
      applied(await removeFromWorkspace(s, person.userId));

      const link = await invite(s, s.owner, null);

      expect(await lookup(person.userId, link.token)).toBe('pending');
      expect(await accept(person.userId, link.token)).toBe('accepted');
    });

    it('keeps an earlier one closed to them after they join again', async () => {
      const s = await setup();
      const person = await teammate(s);
      const earlier = await invite(s, s.owner, null, { teamId: s.team.id });
      applied(await removeFromWorkspace(s, person.userId));
      const later = await invite(s, s.owner, null);
      expect(await accept(person.userId, later.token)).toBe('accepted');

      expect(await lookup(person.userId, earlier.token)).toBe('revoked');
      expect(await accept(person.userId, earlier.token)).toBe('revoked');
      expect(await database.db.select().from(teamMember).where(eq(teamMember.userId, person.userId))).toEqual([]);
    });

    it('is closed to them for a team they were removed from and its projects only', async () => {
      const s = await setup();
      const person = await teammate(s);
      const closed = [
        await invite(s, s.owner, null, { teamId: s.team.id }),
        await invite(s, s.owner, null, { teamId: s.team.id, projectId: s.secret.id }),
      ];
      const open = [await invite(s, s.owner, null), await invite(s, s.owner, null, { teamId: s.secondTeam.id })];

      applied(await run(s, 'team_member.remove', { team_id: s.team.id, user_id: person.userId }));

      for (const { token } of closed) expect(await accept(person.userId, token)).toBe('revoked');
      for (const { token } of open) expect(await accept(person.userId, token)).toBe('accepted');
      expect(await revoked(...closed)).toEqual([false, false]);
      const someone = await createUser(database.db, { email: address() });
      expect(await accept(someone.id, closed[0]?.token ?? '')).toBe('accepted');
    });

    it('is closed to them for a project they were removed from only', async () => {
      const s = await setup();
      const person = await teammate(s);
      const closed = await invite(s, s.owner, null, { teamId: s.team.id, projectId: s.secret.id });
      const open = await invite(s, s.owner, null, { teamId: s.team.id });

      applied(await run(s, 'project_member.remove', { project_id: s.secret.id, user_id: person.userId }));

      expect(await lookup(person.userId, closed.token)).toBe('revoked');
      expect(await accept(person.userId, closed.token)).toBe('revoked');
      expect(await accept(person.userId, open.token)).toBe('accepted');
      expect(await database.db.select().from(projectMember).where(eq(projectMember.projectId, s.secret.id))).toEqual(
        [],
      );
    });
  });

  // While migration 0034 is applied the API from before it still serves: its removals write no invitation.
  describe('a removal that closed no link', () => {
    /** As that API removes: `removed_at` set and the memberships gone, nothing written to the invitations. */
    async function removeWithoutClosing(userId: string) {
      const db = database.db;
      await db.delete(projectMember).where(eq(projectMember.userId, userId));
      await db.delete(teamMember).where(eq(teamMember.userId, userId));
      await db.update(workspaceMember).set({ removedAt: sql`now()` }).where(eq(workspaceMember.userId, userId));
    }
    const lookup = async (userId: string, token: string) =>
      (await http().post('/api/invitations/lookup').set(TEST_USER_HEADER, userId).send({ token }).expect(200)).body
        .status as string;
    const excluded = async (id: string) =>
      (await database.db.select().from(invitation).where(eq(invitation.id, id)))[0]?.excludedUserIds;

    it('keeps a link made before it from them, while they are out and after they join again', async () => {
      const s = await setup();
      const person = await teammate(s);
      const earlier = await invite(s, s.owner, null, { teamId: s.team.id });
      await removeWithoutClosing(person.userId);
      expect(await lookup(person.userId, earlier.token)).toBe('revoked');
      expect(await accept(person.userId, earlier.token)).toBe('revoked');

      const later = await invite(s, s.owner, null);
      expect(await accept(person.userId, later.token)).toBe('accepted');

      expect(await excluded(earlier.id)).toEqual([person.userId]);
      expect(await lookup(person.userId, earlier.token)).toBe('revoked');
      expect(await accept(person.userId, earlier.token)).toBe('revoked');
      expect(await database.db.select().from(teamMember).where(eq(teamMember.userId, person.userId))).toEqual([]);
      const someone = await createUser(database.db, { email: address() });
      expect(await accept(someone.id, earlier.token)).toBe('accepted');
    });

    it('leaves a link made after it open to them when they join by email', async () => {
      const s = await setup();
      const person = await teammate(s);
      await removeWithoutClosing(person.userId);
      const link = await invite(s, s.owner, null, { teamId: s.team.id });
      const byEmail = await invite(s, s.owner, person.address);

      expect(await accept(person.userId, byEmail.token)).toBe('accepted');

      expect(await excluded(link.id)).toEqual([]);
      expect(await accept(person.userId, link.token)).toBe('accepted');
    });
  });

  describe('turning a project private', () => {
    const setAccess = (s: Setup, projectId: string, access: 'public' | 'private') =>
      run(
        s,
        'project.set_access',
        access === 'private'
          ? { project_id: projectId, access, member_ids: [] }
          : {
              project_id: projectId,
              access,
            },
      );

    it('revokes every pending invitation for that project', async () => {
      const s = await setup();
      const open = await createProject(database.db, { teamId: s.team.id, access: 'public' });
      const scope = { teamId: s.team.id, projectId: open.id };
      const sent = [await invite(s, s.owner, address(), scope), await invite(s, s.owner, null, scope)];
      const kept = [
        await invite(s, s.owner, address()),
        await invite(s, s.owner, null, { teamId: s.team.id }),
        await invite(s, s.owner, null, { teamId: s.team.id, projectId: s.secret.id }),
      ];

      applied(await setAccess(s, open.id, 'private'));

      expect(await revoked(...sent, ...kept)).toEqual([true, true, false, false, false]);
      const someone = await createUser(database.db);
      expect(await accept(someone.id, sent[1]?.token ?? '')).toBe('revoked');
      expect(await database.db.select().from(projectMember).where(eq(projectMember.projectId, open.id))).toEqual([]);
    });

    it('leaves invitations alone when the access does not become private', async () => {
      const s = await setup();
      const sent = await invite(s, s.owner, null, { teamId: s.team.id, projectId: s.secret.id });

      applied(await setAccess(s, s.secret.id, 'private'));
      applied(await setAccess(s, s.secret.id, 'public'));

      expect(await revoked(sent)).toEqual([false]);
    });
  });

  describe('demoting an owner', () => {
    it('revokes what they sent and leaves what was sent to them', async () => {
      const s = await setup();
      const sent = [await invite(s, s.owner, address()), await invite(s, s.owner, null, { teamId: s.team.id })];
      const kept = [
        await invite(s, s.other, address()),
        await invite(s, s.other, await emailOf(s.owner), { teamId: s.team.id }),
      ];

      applied(await demote(s, s.owner));

      expect(await revoked(...sent, ...kept)).toEqual([true, true, false, false]);
    });
  });

  describe('removing from a team or a project', () => {
    it('revokes the invitations to their address for that team and its projects only', async () => {
      const s = await setup();
      const person = await teammate(s);
      const sent = [
        await invite(s, s.owner, person.address, { teamId: s.team.id }),
        await invite(s, s.owner, person.address, { teamId: s.team.id, projectId: s.secret.id }),
      ];
      const kept = [
        await invite(s, s.owner, person.address),
        await invite(s, s.owner, person.address, { teamId: s.secondTeam.id }),
        await invite(s, s.owner, address(), { teamId: s.team.id }),
        await invite(s, s.owner, null, { teamId: s.team.id }),
      ];

      applied(await run(s, 'team_member.remove', { team_id: s.team.id, user_id: person.userId }));

      expect(await revoked(...sent, ...kept)).toEqual([true, true, false, false, false, false]);
      for (const { token } of sent) expect(await accept(person.userId, token)).toBe('revoked');
    });

    it('revokes the invitations to their address for that project only', async () => {
      const s = await setup();
      const person = await teammate(s);
      const sent = await invite(s, s.owner, person.address, { teamId: s.team.id, projectId: s.secret.id });
      const kept = [
        await invite(s, s.owner, person.address),
        await invite(s, s.owner, person.address, { teamId: s.team.id }),
        await invite(s, s.owner, person.address, { teamId: s.secondTeam.id, projectId: s.secondSecret.id }),
        await invite(s, s.owner, address(), { teamId: s.team.id, projectId: s.secret.id }),
      ];

      applied(await run(s, 'project_member.remove', { project_id: s.secret.id, user_id: person.userId }));

      expect(await revoked(sent, ...kept)).toEqual([true, false, false, false, false]);
      expect(await accept(person.userId, sent.token)).toBe('revoked');
    });
  });

  describe('a sender who is no longer an owner', () => {
    // The role is changed in the database alone: the invitation row is still open, as one written before could be.
    it.each([
      ['demoted', { role: 'member' as const }],
      ['removed', { removedAt: new Date() }],
    ])('has invitations that answer revoked and let nobody sign in (%s)', async (_, change) => {
      const s = await setup();
      const invited = address();
      const byEmail = await invite(s, s.owner, invited);
      const byLink = await invite(s, s.owner, null);
      await database.db.update(workspaceMember).set(change).where(eq(workspaceMember.userId, s.owner));
      const person = await createUser(database.db);

      const looked = await http().post('/api/invitations/lookup').send({ token: byLink.token }).expect(200);
      expect(looked.body).toEqual({ status: 'revoked' });
      expect(await accept(person.id, byLink.token)).toBe('revoked');
      expect(await database.db.select().from(workspaceMember).where(eq(workspaceMember.userId, person.id))).toEqual([]);
      for (const body of [{ email: invited }, { email: address(), invitationToken: byLink.token }]) {
        const signIn = await http().post('/api/auth/sign-in').send(body).expect(200);
        expect(signIn.body).toEqual({ status: 'invite_only' });
      }
      expect(await revoked(byEmail, byLink)).toEqual([false, false]);
    });
  });

  describe('races', () => {
    const waiting = async (count: number) =>
      expect
        .poll(async () => {
          const { rows } = await database.db.execute(
            sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
          );
          return rows.length;
        })
        .toBe(count);

    /**
     * Holds the workspace's change counter, the last lock of a write, so `first` stops just before it commits, then
     * starts `second` and waits for it to queue too.
     */
    async function inOrder<A, B>(s: Setup, first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> {
      let running: [Promise<A>, Promise<B>] | undefined;
      await database.db.transaction(async (tx: Transaction) => {
        await tx.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, s.workspaceId)).for('update');
        const one = first();
        await waiting(1);
        const two = second();
        await waiting(2);
        running = [one, two];
      });
      if (!running) throw new Error('Nothing ran');
      return Promise.all(running);
    }

    it.each([
      ['removal', removeFromWorkspace],
      ['demotion', demote],
    ])('refuses an accept that runs while the %s of the sender commits', async (_, change) => {
      const s = await setup();
      const person = await createUser(database.db);
      const { token } = await invite(s, s.owner, null, { teamId: s.team.id });

      const [changed, status] = await inOrder(
        s,
        () => change(s, s.owner),
        () => accept(person.id, token),
      );

      applied(changed);
      expect(status).toBe('revoked');
      expect(await database.db.select().from(teamMember).where(eq(teamMember.userId, person.id))).toEqual([]);
    });

    it('keeps an accept that came first, and then applies the demotion', async () => {
      const s = await setup();
      const person = await createUser(database.db);
      const used = await invite(s, s.owner, null, { teamId: s.team.id });
      const open = await invite(s, s.owner, null);

      const [status, demoted] = await inOrder(
        s,
        () => accept(person.id, used.token),
        () => demote(s, s.owner),
      );

      expect(status).toBe('accepted');
      applied(demoted);
      expect(await revoked(used, open)).toEqual([false, true]);
    });

    it('refuses an accept that runs while the project turns private', async () => {
      const s = await setup();
      const open = await createProject(database.db, { teamId: s.team.id, access: 'public' });
      const person = await createUser(database.db);
      const { token } = await invite(s, s.owner, null, { teamId: s.team.id, projectId: open.id });

      const [changed, status] = await inOrder(
        s,
        () => run(s, 'project.set_access', { project_id: open.id, access: 'private', member_ids: [] }),
        () => accept(person.id, token),
      );

      applied(changed);
      expect(status).toBe('revoked');
      expect(await database.db.select().from(teamMember).where(eq(teamMember.userId, person.id))).toEqual([]);
    });

    it('keeps the removal when the person accepts while it commits', async () => {
      const s = await setup();
      const person = await teammate(s);
      const { token } = await invite(s, s.owner, person.address, { teamId: s.team.id });

      const [removal, status] = await inOrder(
        s,
        () => removeFromWorkspace(s, person.userId),
        () => accept(person.userId, token),
      );

      applied(removal);
      expect(status).toBe('revoked');
      const [member] = await database.db
        .select()
        .from(workspaceMember)
        .where(eq(workspaceMember.userId, person.userId));
      expect(member?.removedAt).not.toBeNull();
      expect(await database.db.select().from(teamMember).where(eq(teamMember.userId, person.userId))).toEqual([]);
    });

    it('removes what an accept added when the accept came first', async () => {
      const s = await setup();
      const person = await createUser(database.db);
      await createWorkspaceMember(database.db, { workspaceId: s.workspaceId, userId: person.id, role: 'member' });
      const { token } = await invite(s, s.owner, person.email, { teamId: s.team.id, projectId: s.secret.id });

      const [status, removal] = await inOrder(
        s,
        () => accept(person.id, token),
        () => removeFromWorkspace(s, person.id),
      );

      expect(status).toBe('accepted');
      applied(removal);
      expect(await database.db.select().from(teamMember).where(eq(teamMember.userId, person.id))).toEqual([]);
      expect(await database.db.select().from(projectMember).where(eq(projectMember.userId, person.id))).toEqual([]);
    });

    it('revokes an invitation that the demoted owner was sending at the same time', async () => {
      const s = await setup();
      let demoted: Promise<MutationResultEntry> | undefined;
      let id = '';
      await database.db.transaction(async (tx) => {
        const { results } = await app
          .get(InvitationService, { strict: false })
          .inviteInTransaction(tx, { userId: s.owner, workspaceId: s.workspaceId }, {}, [address()]);
        id = results[0]?.invitation?.id ?? '';
        demoted = demote(s, s.owner);
        await waiting(1);
      });

      if (!demoted) throw new Error('The demotion did not run');
      applied(await demoted);
      expect(await revoked({ id })).toEqual([true]);
    });

    it.each(['email', 'link'])('refuses a new %s invitation of an owner who is being demoted', async (kind) => {
      const s = await setup();
      const body = kind === 'email' ? { emails: [address()] } : {};
      const path = kind === 'email' ? '/api/invitations' : '/api/invitations/link';

      const [demoted, response] = await inOrder(
        s,
        () => demote(s, s.owner),
        async () => await http().post(path).set(TEST_USER_HEADER, s.owner).send(body),
      );

      applied(demoted);
      expect(response.status).toBe(403);
      expect(await database.db.select().from(invitation).where(eq(invitation.workspaceId, s.workspaceId))).toEqual([]);
    });
  });
});
