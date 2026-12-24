import 'reflect-metadata';
import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  createEmailInvitationsResultSchema,
  createLinkInvitationResultSchema,
  INVITATION_EXPIRES_IN_DAYS,
  invitationListSchema,
  invitationSchema,
} from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { Database } from '../database/database.js';
import { invitation, user } from '../database/schema.js';
import { MailService } from '../mail/mail.service.js';
import { MailDeliveryError } from '../mail/mail-transport.js';
import { RateLimiter } from '../rate-limit/rate-limiter.js';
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
import { lastInvitationEmail, sentEmails } from '../test/mail.js';
import { carryCounts, setCounts } from '../test/rate-limit.js';
import { INVITATION_LIMIT, InvitationService } from './invitation.service.js';
import { InvitationEmailWorker } from './invitation-email.worker.js';
import { hashInvitationToken } from './invitation-token.js';
import { sendInvitationEmailJob } from './send-invitation-email.job.js';

// F2 through the real endpoints: who may invite, what is stored, the queued email and its worker.

const appUrl = 'https://app.thrustq.test';
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest();

describe.runIf(hasTestDatabase)('invitations', { timeout: 30_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      JOBS_RUNNER: 'on',
      PUBLIC_APP_URL: appUrl,
      SIGN_IN_CODE_SECRET: 'test-only-sign-in-code-secret-0123456789',
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  // A workspace with an owner, a member, a team (with its Triage project) and a private project.
  async function setup() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const member = (await createWorkspaceMember(database.db, { workspaceId })).userId;
    const team = await createTeam(database.db, { workspaceId });
    const privateProject = await createProject(database.db, { teamId: team.id, access: 'private' });
    return { workspaceId, owner, member, team, privateProject };
  }
  type Setup = Awaited<ReturnType<typeof setup>>;

  const as = (userId: string) => ({
    invite: (body: object) =>
      request(app.getHttpServer()).post('/api/invitations').set(TEST_USER_HEADER, userId).send(body),
    link: (body: object = {}) =>
      request(app.getHttpServer()).post('/api/invitations/link').set(TEST_USER_HEADER, userId).send(body),
    list: (query = '') => request(app.getHttpServer()).get(`/api/invitations${query}`).set(TEST_USER_HEADER, userId),
    revoke: (id: string) => request(app.getHttpServer()).delete(`/api/invitations/${id}`).set(TEST_USER_HEADER, userId),
  });

  let addresses = 0;
  const address = () => `invitee-${++addresses}@example.test`;
  const row = async (id: string) => (await database.db.select().from(invitation).where(eq(invitation.id, id)))[0];
  const emailOf = async (userId: string) =>
    (await database.db.select({ email: user.email }).from(user).where(eq(user.id, userId)))[0]?.email ?? '';
  const jobs = async (id: string) => {
    const { rows } = await database.db.execute<{ count: string }>(
      sql`select count(*) from pgboss.job where name = ${sendInvitationEmailJob.name} and data->>'invitationId' = ${id}`,
    );
    return Number(rows[0]?.count);
  };
  /**
   * Drops the invitation emails that earlier tests left in the queue and waits for the one being sent, so that from here
   * on only the test itself sends: a count of the emails holds only then.
   */
  const quietQueue = async () => {
    const name = sendInvitationEmailJob.name;
    await database.db.execute(sql`delete from pgboss.job where name = ${name} and state in ('created', 'retry')`);
    await vi.waitFor(
      async () => {
        const { rows } = await database.db.execute<{ count: string }>(
          sql`select count(*) from pgboss.job where name = ${name} and state = 'active'`,
        );
        expect(Number(rows[0]?.count)).toBe(0);
      },
      { timeout: 20_000, interval: 100 },
    );
  };
  /** Waits for the worker, which polls the queue. */
  const emailTo = (to: string, count = 1) =>
    vi.waitFor(
      () => {
        const sent = sentEmails(app).filter((message) => message.to === to && message.subject.includes('invited you'));
        expect(sent.length).toBeGreaterThanOrEqual(count);
        return lastInvitationEmail(app, to);
      },
      { timeout: 20_000, interval: 100 },
    );

  describe('who may call the endpoints', () => {
    it('lets owners only: a member gets 403 on all of them, someone in no workspace 404, nobody signed in 401', async () => {
      const { workspaceId, owner, member } = await setup();
      const pending = await createInvitation(database.db, { workspaceId, invitedById: owner });
      const stranger = (await createWorkspaceMember(database.db)).userId;
      const lonely = (await createUser(database.db)).id;

      for (const [userId, status] of [
        [member, 403],
        [lonely, 404],
      ] as const) {
        const caller = as(userId);
        await caller.invite({ emails: [address()] }).expect(status);
        await caller.link().expect(status);
        await caller.list().expect(status);
        await caller.revoke(pending.id).expect(status);
      }
      expect(apiErrorSchema.parse((await as(member).list().expect(403)).body).code).toBe('forbidden');

      const http = request(app.getHttpServer());
      await http
        .post('/api/invitations')
        .send({ emails: [address()] })
        .expect(401);
      await http.post('/api/invitations/link').send({}).expect(401);
      await http.get('/api/invitations').expect(401);
      await http.delete(`/api/invitations/${pending.id}`).expect(401);

      // Another workspace's owner can't see or revoke it either: not found, as if it didn't exist.
      await as(stranger).revoke(pending.id).expect(403);
      const otherOwner = (await createWorkspaceMember(database.db, { role: 'owner' })).userId;
      await as(otherOwner).revoke(pending.id).expect(404);
      expect((await as(otherOwner).list().expect(200)).body.invitations).toEqual([]);
      expect((await row(pending.id))?.revokedAt).toBeNull();
    });

    it('creates nothing for a member', async () => {
      const { workspaceId, member } = await setup();
      await as(member)
        .invite({ emails: [address()] })
        .expect(403);
      await as(member).link().expect(403);
      expect(await database.db.select().from(invitation).where(eq(invitation.workspaceId, workspaceId))).toEqual([]);
    });
  });

  describe('inviting by email', () => {
    it('stores a pending invitation for 7 days with no token, queues one job, and the worker sends the email', async () => {
      const { workspaceId, owner } = await setup();
      const email = address();
      const response = await as(owner)
        .invite({ emails: [`  ${email.toUpperCase()} `] })
        .expect(201);
      const { results } = createEmailInvitationsResultSchema.parse(response.body);
      expect(results).toMatchObject([{ email, status: 'invited', inOtherWorkspace: false }]);
      const id = results[0]?.invitation?.id ?? '';

      const stored = await row(id);
      expect(stored).toMatchObject({
        workspaceId,
        kind: 'email',
        email,
        teamId: null,
        projectId: null,
        invitedById: owner,
        acceptedAt: null,
        revokedAt: null,
      });
      expect(stored && stored.expiresAt.getTime() - stored.createdAt.getTime()).toBe(
        INVITATION_EXPIRES_IN_DAYS * 86_400_000,
      );
      expect(await jobs(id)).toBe(1);

      // The email carries the link with the token in the fragment; the worker stored its hash.
      const { link, token, message } = await emailTo(email);
      expect(link).toMatch(/^https:\/\/app\.thrustq\.test\/invite#token=[\w-]{43}$/);
      expect(message.subject).toMatch(/invited you to Workspace \d+ on Thrustq/);
      await vi.waitFor(async () => expect((await row(id))?.tokenHash).toEqual(sha256(token)));
    });

    it('stores only the hash of the token: the token is nowhere in the table or in the queue', async () => {
      const { owner } = await setup();
      const email = address();
      await as(owner)
        .invite({ emails: [email] })
        .expect(201);
      const { token } = await emailTo(email);

      const dump = await database.db.execute(sql`
        select row_to_json(i)::text as value from invitation i
        union all select row_to_json(j)::text from pgboss.job j where j.name = ${sendInvitationEmailJob.name}`);
      const text = dump.rows.map((r) => String(r.value)).join('\n');
      for (const value of [token, Buffer.from(token).toString('hex'), Buffer.from(token).toString('base64')]) {
        expect(text).not.toContain(value);
      }
    });

    it('carries the invitation id and nothing else in the job', async () => {
      const { owner } = await setup();
      const email = address();
      const { body } = await as(owner)
        .invite({ emails: [email] })
        .expect(201);
      const id = body.results[0].invitation.id;
      const { rows } = await database.db.execute<{ data: unknown }>(
        sql`select data from pgboss.job where name = ${sendInvitationEmailJob.name} and data->>'invitationId' = ${id}`,
      );
      expect(rows.map((r) => r.data)).toEqual([{ invitationId: id }]);
    });

    it('answers each address on its own and keeps going past the ones it refuses', async () => {
      const { owner, member, team, workspaceId } = await setup();
      const memberEmail = await emailOf(member);
      const ownerEmail = await emailOf(owner);
      const otherWorkspaceUser = (await createWorkspaceMember(database.db)).userId;
      const elsewhere = await emailOf(otherWorkspaceUser);
      const fresh = address();

      const { body } = await as(owner)
        .invite({
          emails: ['not an address', ownerEmail, memberEmail, elsewhere, fresh, fresh.toUpperCase()],
          teamId: team.id,
        })
        .expect(201);
      const { results } = createEmailInvitationsResultSchema.parse(body);
      expect(results.map(({ email, status, inOtherWorkspace }) => ({ email, status, inOtherWorkspace }))).toEqual([
        { email: 'not an address', status: 'invalid_email', inOtherWorkspace: false },
        // Owners are in every team.
        { email: ownerEmail, status: 'already_in_scope', inOtherWorkspace: false },
        // In the workspace, not in the team: added directly with a mutation, no invitation.
        { email: memberEmail, status: 'in_workspace', inOtherWorkspace: false },
        // The invitation is still sent: the owner only gets the hint (D19).
        { email: elsewhere, status: 'invited', inOtherWorkspace: true },
        { email: fresh, status: 'invited', inOtherWorkspace: false },
      ]);
      expect(results.filter((r) => r.invitation === null).map((r) => r.status)).toEqual([
        'invalid_email',
        'already_in_scope',
        'in_workspace',
      ]);
      const stored = await database.db.select().from(invitation).where(eq(invitation.workspaceId, workspaceId));
      expect(stored.map((r) => r.email).sort()).toEqual([elsewhere, fresh].sort());
    });

    it('tells people already in the workspace, team or project from people who are not', async () => {
      const { owner, member, team, privateProject, workspaceId } = await setup();
      const teammate = (await createTeamMember(database.db, { teamId: team.id })).userId;
      const inProject = (await createProjectMember(database.db, { projectId: privateProject.id })).userId;
      const publicProject = await createProject(database.db, { teamId: team.id });
      const status = async (userId: string, scope: object) =>
        (
          await as(owner)
            .invite({ emails: [await emailOf(userId)], ...scope })
            .expect(201)
        ).body.results[0].status;

      expect(await status(member, {})).toBe('already_in_scope');
      expect(await status(member, { teamId: team.id })).toBe('in_workspace');
      expect(await status(teammate, { teamId: team.id })).toBe('already_in_scope');
      expect(await status(teammate, { projectId: publicProject.id })).toBe('already_in_scope');
      expect(await status(teammate, { projectId: privateProject.id })).toBe('in_workspace');
      expect(await status(inProject, { projectId: privateProject.id })).toBe('already_in_scope');
      // A former member of the workspace can be invited again.
      const former = (await createWorkspaceMember(database.db, { workspaceId, removedAt: sql`now()` as never })).userId;
      expect(await status(former, {})).toBe('invited');
    });

    it('scopes an invitation to a team or a project, taking the project’s team', async () => {
      const { owner, team, privateProject } = await setup();
      const forTeam = (
        await as(owner)
          .invite({ emails: [address()], teamId: team.id })
          .expect(201)
      ).body.results[0];
      expect(forTeam.invitation).toMatchObject({ teamId: team.id, projectId: null });
      const forProject = (
        await as(owner)
          .invite({ emails: [address()], projectId: privateProject.id })
          .expect(201)
      ).body.results[0];
      expect(forProject.invitation).toMatchObject({ teamId: team.id, projectId: privateProject.id });
      const both = await as(owner)
        .invite({ emails: [address()], teamId: team.id, projectId: privateProject.id })
        .expect(201);
      expect(both.body.results[0].invitation).toMatchObject({ teamId: team.id, projectId: privateProject.id });
    });

    it('refuses a project that is not in the team named (400), and a team or project of another workspace (404)', async () => {
      const { owner, privateProject } = await setup();
      const otherTeam = await createTeam(database.db, { workspaceId: (await setup()).workspaceId });
      await as(owner)
        .invite({ emails: [address()], teamId: otherTeam.id, projectId: privateProject.id })
        .expect(404);
      const sameWorkspaceTeam = await createTeam(database.db, { workspaceId: privateProject.workspaceId });
      expect(
        apiErrorSchema.parse(
          (
            await as(owner)
              .invite({ emails: [address()], teamId: sameWorkspaceTeam.id, projectId: privateProject.id })
              .expect(400)
          ).body,
        ).code,
      ).toBe('bad_request');
      const foreign = await createProject(database.db);
      await as(owner)
        .invite({ emails: [address()], projectId: foreign.id })
        .expect(404);
      await as(owner).link({ projectId: foreign.id }).expect(404);
      await as(owner).list(`?teamId=${otherTeam.id}`).expect(404);
    });

    it.each([
      ['no addresses', { emails: [] }],
      ['too many addresses', { emails: Array.from({ length: 51 }, (_, i) => `a${i}@example.test`) }],
      ['an unknown field', { emails: ['a@example.test'], colour: 'red' }],
      ['a role that does not exist', { emails: ['a@example.test'], role: 'superuser' }],
      ['a malformed team id', { emails: ['a@example.test'], teamId: 'nope' }],
    ])('refuses %s with the validation error', async (_, body) => {
      const { owner } = await setup();
      const response = await as(owner).invite(body).expect(400);
      expect(apiErrorSchema.parse(response.body).code).toBe('validation_failed');
    });

    it('is limited per workspace, counted per address, and a member can not use the limit up', async () => {
      const { owner, member, workspaceId } = await setup();
      const limiter = app.get(RateLimiter);
      await limiter.hit(INVITATION_LIMIT, workspaceId);
      await setCounts(database.db, INVITATION_LIMIT, INVITATION_LIMIT.limit - 1);
      await as(member)
        .invite({ emails: [address()] })
        .expect(403);
      await as(owner)
        .invite({ emails: [address()] })
        .expect(201);
      await carryCounts(database.db, INVITATION_LIMIT);
      const limited = await as(owner)
        .invite({ emails: [address()] })
        .expect(429);
      expect(apiErrorSchema.parse(limited.body).code).toBe('rate_limited');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      await as(owner).link().expect(429);
      expect((await database.db.select().from(invitation).where(eq(invitation.workspaceId, workspaceId))).length).toBe(
        1,
      );
    });
  });

  describe('inviting again', () => {
    it('resends a pending invitation: the same row, 7 more days, no token until the new email', async () => {
      const { owner, workspaceId } = await setup();
      const email = address();
      const first = (
        await as(owner)
          .invite({ emails: [email] })
          .expect(201)
      ).body.results[0];
      const firstEmail = await emailTo(email);
      const id: string = first.invitation.id;
      await database.db.execute(sql`update invitation set expires_at = now() + interval '1 day' where id = ${id}`);
      const second = (
        await as(owner)
          .invite({ emails: [email] })
          .expect(201)
      ).body.results[0];
      expect(second).toMatchObject({ status: 'resent', invitation: { id } });

      const resent = await row(id);
      expect(resent && resent.expiresAt.getTime() - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
      const secondEmail = await vi.waitFor(
        () => {
          const latest = lastInvitationEmail(app, email);
          expect(latest.token).not.toBe(firstEmail.token);
          return latest;
        },
        { timeout: 20_000, interval: 100 },
      );
      // The new token replaced the old one: the first link no longer matches anything.
      await vi.waitFor(async () => expect((await row(id))?.tokenHash).toEqual(sha256(secondEmail.token)));
      expect(await database.db.select().from(invitation).where(eq(invitation.workspaceId, workspaceId))).toHaveLength(
        1,
      );
    });

    it('revokes an expired invitation and makes a new one', async () => {
      const { owner, workspaceId } = await setup();
      const email = address();
      const old = await createInvitation(database.db, {
        workspaceId,
        email,
        invitedById: owner,
        expiresAt: sql`now() - interval '1 minute'` as never,
      });
      const again = (
        await as(owner)
          .invite({ emails: [email] })
          .expect(201)
      ).body.results[0];
      expect(again.status).toBe('invited');
      expect(again.invitation.id).not.toBe(old.id);
      expect((await row(old.id))?.revokedAt).not.toBeNull();
      await emailTo(email);
    });

    it('does not deadlock when two requests invite the same addresses in opposite orders', async () => {
      const { owner, workspaceId } = await setup();
      const emails = Array.from({ length: 5 }, () => address());
      for (let round = 0; round < 3; round++) {
        const answers = await Promise.all([
          as(owner).invite({ emails }),
          as(owner).invite({ emails: [...emails].reverse() }),
          as(owner).invite({ emails }),
          as(owner).invite({ emails: [...emails].reverse() }),
        ]);
        expect(answers.map((answer) => answer.status)).toEqual([201, 201, 201, 201]);
        // The results come in the order sent, whatever order the locks were taken in.
        expect(answers[1]?.body.results.map((r: { email: string }) => r.email)).toEqual([...emails].reverse());
      }
      const stored = await database.db.select().from(invitation).where(eq(invitation.workspaceId, workspaceId));
      expect(stored).toHaveLength(5);
      // The resends queued many jobs: drop them, so the worker's backlog doesn't slow the tests after this one.
      await database.db.execute(
        sql`delete from pgboss.job where name = ${sendInvitationEmailJob.name} and data->>'invitationId' in (${sql.join(
          stored.map((r) => sql`${r.id}`),
          sql`, `,
        )})`,
      );
    });

    it('leaves exactly one open invitation when the same address is invited at once', async () => {
      const { owner, workspaceId } = await setup();
      const email = address();
      const answers = await Promise.all(
        Array.from({ length: 4 }, () =>
          as(owner)
            .invite({ emails: [email] })
            .expect(201),
        ),
      );
      expect(answers.map((a) => a.body.results[0].status).sort()).toEqual(['invited', 'resent', 'resent', 'resent']);
      expect(await database.db.select().from(invitation).where(eq(invitation.workspaceId, workspaceId))).toHaveLength(
        1,
      );
    });
  });

  describe('the role (#700)', () => {
    it('invites a member unless the owner says owner, and a resend keeps the role until told otherwise', async () => {
      const { owner } = await setup();
      const email = address();
      const invite = async (role?: string) =>
        (
          await as(owner)
            .invite({ emails: [email], ...(role ? { role } : {}) })
            .expect(201)
        ).body.results[0];
      const first = await invite();
      expect(first.invitation.role).toBe('member');
      expect((await invite('owner')).invitation).toMatchObject({ id: first.invitation.id, role: 'owner' });
      expect((await invite()).invitation.role).toBe('owner');
      expect((await invite('member')).invitation.role).toBe('member');
      expect((await row(first.invitation.id))?.role).toBe('member');
      await as(owner)
        .invite({ emails: [address()], role: 'superuser' })
        .expect(400);
    });

    it('keeps the role of an expired invitation that is sent again', async () => {
      const { owner, workspaceId } = await setup();
      const email = address();
      await createInvitation(database.db, {
        workspaceId,
        email,
        role: 'owner',
        invitedById: owner,
        expiresAt: sql`now() - interval '1 minute'` as never,
      });
      const again = (
        await as(owner)
          .invite({ emails: [email] })
          .expect(201)
      ).body.results[0];
      expect(again).toMatchObject({ status: 'invited', invitation: { role: 'owner' } });
      await emailTo(email);
    });

    it('lets no member invite an owner, and no link carry a role', async () => {
      const { owner, member, workspaceId } = await setup();
      await as(member)
        .invite({ emails: [address()], role: 'owner' })
        .expect(403);
      await as(owner).link({ role: 'owner' }).expect(400);
      expect(await database.db.select().from(invitation).where(eq(invitation.workspaceId, workspaceId))).toEqual([]);
      expect((await as(owner).link().expect(201)).body.invitation.role).toBe('member');
    });
  });

  describe('invitation links', () => {
    it('makes a single-use link: the token shown once, only its hash stored, 7 days', async () => {
      const { owner, workspaceId, team } = await setup();
      const response = await as(owner).link({ teamId: team.id }).expect(201);
      const { invitation: created, link } = createLinkInvitationResultSchema.parse(response.body);
      expect(link).toMatch(/^https:\/\/app\.thrustq\.test\/invite#token=[\w-]{43}$/);
      const token = new URL(link).hash.replace('#token=', '');

      const stored = await row(created.id);
      expect(stored).toMatchObject({ workspaceId, kind: 'link', email: null, teamId: team.id, acceptedAt: null });
      expect(stored?.tokenHash).toEqual(hashInvitationToken(token));
      expect(stored && stored.expiresAt.getTime() - stored.createdAt.getTime()).toBe(
        INVITATION_EXPIRES_IN_DAYS * 86_400_000,
      );
      // No email, no job.
      expect(await jobs(created.id)).toBe(0);

      const dump = await database.db.execute(sql`select row_to_json(i)::text as value from invitation i`);
      const text = dump.rows.map((r) => String(r.value)).join('\n');
      expect(text).not.toContain(token);
      // The list and the invitation never carry the token or its hash.
      const listed = (await as(owner).list().expect(200)).body;
      expect(JSON.stringify(listed)).not.toContain(token);
      expect(JSON.stringify(response.body.invitation)).not.toMatch(/token/i);
    });

    it('makes a different token every time', async () => {
      const { owner } = await setup();
      const links = await Promise.all([as(owner).link(), as(owner).link()]);
      expect(new Set(links.map((l) => l.body.link)).size).toBe(2);
    });
  });

  describe('listing pending invitations', () => {
    it('lists the pending ones, newest first, without the revoked, expired and accepted', async () => {
      const { owner, workspaceId } = await setup();
      const mine = { workspaceId, invitedById: owner };
      const first = await createInvitation(database.db, mine);
      const second = await createInvitation(database.db, { ...mine, kind: 'link' });
      await createInvitation(database.db, { ...mine, revokedAt: sql`now()` as never });
      await createInvitation(database.db, { ...mine, expiresAt: sql`now() - interval '1 second'` as never });
      await createInvitation(database.db, { ...mine, acceptedAt: sql`now()` as never });
      await createInvitation(database.db, {});

      const { body } = await as(owner).list().expect(200);
      const parsed = invitationListSchema.parse(body);
      expect(parsed.invitations.map((i) => i.id)).toEqual([second.id, first.id]);
      expect(parsed.invitations[0]).toMatchObject({ kind: 'link', email: null, invitedById: owner });
    });

    it('filters by team and project, a team including its projects', async () => {
      const { owner, workspaceId, team, privateProject } = await setup();
      const mine = { workspaceId, invitedById: owner };
      const forWorkspace = await createInvitation(database.db, mine);
      const forTeam = await createInvitation(database.db, { ...mine, teamId: team.id });
      const forProject = await createInvitation(database.db, {
        ...mine,
        teamId: team.id,
        projectId: privateProject.id,
      });

      const ids = async (query: string) =>
        (await as(owner).list(query).expect(200)).body.invitations.map((i: { id: string }) => i.id);
      expect((await ids('')).sort()).toEqual([forWorkspace.id, forTeam.id, forProject.id].sort());
      expect((await ids(`?teamId=${team.id}`)).sort()).toEqual([forTeam.id, forProject.id].sort());
      expect(await ids(`?projectId=${privateProject.id}`)).toEqual([forProject.id]);
      await as(owner).list('?teamId=nope').expect(400);
    });
  });

  describe('revoking', () => {
    it('revokes at once, twice is fine, and the worker then sends nothing', async () => {
      const { owner } = await setup();
      const email = address();
      const created = (
        await as(owner)
          .invite({ emails: [email] })
          .expect(201)
      ).body.results[0].invitation;
      const revoked = await as(owner).revoke(created.id).expect(200);
      expect(invitationSchema.parse(revoked.body)).toMatchObject({ id: created.id });
      expect((await row(created.id))?.revokedAt).not.toBeNull();
      const again = await as(owner).revoke(created.id).expect(200);
      expect(again.body.id).toBe(created.id);

      // The queued job may have run before the revoke; from here on only the run below could send.
      await quietQueue();
      const before = sentEmails(app).length;
      expect(await app.get(InvitationEmailWorker).send(created.id)).toBe(false);
      expect(sentEmails(app).length).toBe(before);
      expect((await as(owner).list().expect(200)).body.invitations).toEqual([]);
    });

    it('frees the address for a new invitation', async () => {
      const { owner } = await setup();
      const email = address();
      const created = (
        await as(owner)
          .invite({ emails: [email] })
          .expect(201)
      ).body.results[0].invitation;
      await as(owner).revoke(created.id).expect(200);
      const next = (
        await as(owner)
          .invite({ emails: [email] })
          .expect(201)
      ).body.results[0];
      expect(next.status).toBe('invited');
      expect(next.invitation.id).not.toBe(created.id);
    });

    it('refuses an accepted invitation (409) and an unknown one (404)', async () => {
      const { owner, workspaceId } = await setup();
      const accepted = await createInvitation(database.db, {
        workspaceId,
        invitedById: owner,
        acceptedAt: sql`now()` as never,
      });
      expect(apiErrorSchema.parse((await as(owner).revoke(accepted.id).expect(409)).body).code).toBe('conflict');
      expect((await row(accepted.id))?.revokedAt).toBeNull();
      await as(owner).revoke('0193f300-0000-7000-8000-000000000001').expect(404);
      await as(owner).revoke('nope').expect(400);
    });
  });

  describe('the queued email', () => {
    const service = () => app.get(InvitationService);
    const asOwner = (setupResult: Setup) => ({ userId: setupResult.owner, workspaceId: setupResult.workspaceId });

    it('exists only if the invitation committed: a rolled-back transaction leaves no invitation and no job', async () => {
      const fixture = await setup();
      const email = address();
      const db = app.get(Database);
      const jobsBefore = (
        await database.db.execute(sql`select count(*) from pgboss.job where name = ${sendInvitationEmailJob.name}`)
      ).rows[0]?.count;

      let id = '';
      await expect(
        db.transaction(async (tx) => {
          const { results } = await service().inviteInTransaction(tx, asOwner(fixture), {}, [email]);
          id = results[0]?.invitation?.id ?? '';
          // Inside the transaction both exist.
          expect(id).not.toBe('');
          throw new Error('rolled back');
        }),
      ).rejects.toThrow('rolled back');

      expect(await row(id)).toBeUndefined();
      expect(
        (await database.db.execute(sql`select count(*) from pgboss.job where name = ${sendInvitationEmailJob.name}`))
          .rows[0]?.count,
      ).toBe(jobsBefore);
      expect(await jobs(id)).toBe(0);
      // Nothing was sent: wait past a polling interval.
      await new Promise((resolve) => setTimeout(resolve, 3000));
      expect(sentEmails(app).filter((message) => message.to === email)).toEqual([]);
    });

    it('commits the invitation and the job together', async () => {
      const fixture = await setup();
      const email = address();
      const { results } = await app
        .get(Database)
        .transaction((tx) => service().inviteInTransaction(tx, asOwner(fixture), {}, [email]));
      const id = results[0]?.invitation?.id ?? '';
      expect(await row(id)).toBeDefined();
      expect(await jobs(id)).toBe(1);
      await emailTo(email);
    });

    it('is refused inside the transaction for a member, before anything is written', async () => {
      const fixture = await setup();
      await expect(
        app
          .get(Database)
          .transaction((tx) =>
            service().inviteInTransaction(tx, { userId: fixture.member, workspaceId: fixture.workspaceId }, {}, [
              address(),
            ]),
          ),
      ).rejects.toMatchObject({ status: 403 });
    });

    describe('the worker', () => {
      const worker = () => app.get(InvitationEmailWorker);

      async function pendingInvitation(overrides: Parameters<typeof createInvitation>[1] = {}) {
        const { owner, workspaceId } = await setup();
        // Created straight in the table: no job is queued, so the test runs the worker itself.
        const created = await createInvitation(database.db, { workspaceId, invitedById: owner, ...overrides });
        await quietQueue();
        return created;
      }

      it('makes the token, stores its hash and sends the email once, however often the job runs', async () => {
        const created = await pendingInvitation();
        const to = created.email ?? '';
        expect(await worker().send(created.id)).toBe(true);
        const sent = lastInvitationEmail(app, to);
        expect((await row(created.id))?.tokenHash).toEqual(sha256(sent.token));

        const before = sentEmails(app).length;
        expect(await worker().send(created.id)).toBe(false);
        expect(sentEmails(app).length).toBe(before);
        expect((await row(created.id))?.tokenHash).toEqual(sha256(sent.token));
      });

      it('names the team or project and who invited', async () => {
        const { owner, workspaceId, team, privateProject } = await setup();
        const forProject = await createInvitation(database.db, {
          workspaceId,
          invitedById: owner,
          teamId: team.id,
          projectId: privateProject.id,
        });
        await worker().send(forProject.id);
        const { message } = lastInvitationEmail(app, forProject.email ?? '');
        expect(message.text).toContain(`${privateProject.name} in the workspace`);
        expect(message.text).toMatch(/^Person \d+ invited you to join /m);
      });

      it.each([
        ['revoked', { revokedAt: sql`now()` as never }],
        ['expired', { expiresAt: sql`now() - interval '1 second'` as never }],
        ['accepted', { acceptedAt: sql`now()` as never }],
        ['a link', { kind: 'link' as const }],
      ])('sends nothing for an invitation that is %s', async (_, overrides) => {
        const created = await pendingInvitation(overrides);
        const before = sentEmails(app).length;
        expect(await worker().send(created.id)).toBe(false);
        expect(sentEmails(app).length).toBe(before);
      });

      it('sends nothing for an invitation that does not exist', async () => {
        await quietQueue();
        const before = sentEmails(app).length;
        expect(await worker().send('0193f300-0000-7000-8000-0000000000aa')).toBe(false);
        expect(sentEmails(app).length).toBe(before);
      });

      it('gives the hash back when the provider refuses, so the retry sends', async () => {
        const created = await pendingInvitation();
        const send = vi
          .spyOn(app.get(MailService), 'sendInvitationEmail')
          .mockRejectedValueOnce(new MailDeliveryError('provider down'));
        try {
          await expect(worker().send(created.id)).rejects.toThrow('provider down');
          expect((await row(created.id))?.tokenHash).toBeNull();
          expect(await worker().send(created.id)).toBe(true);
        } finally {
          send.mockRestore();
        }
        expect((await row(created.id))?.tokenHash).toEqual(sha256(lastInvitationEmail(app, created.email ?? '').token));
      });

      it('sends again after a resend cleared the token', async () => {
        const created = await pendingInvitation();
        await worker().send(created.id);
        const first = lastInvitationEmail(app, created.email ?? '');
        await database.db.update(invitation).set({ tokenHash: null }).where(eq(invitation.id, created.id));
        expect(await worker().send(created.id)).toBe(true);
        expect(lastInvitationEmail(app, created.email ?? '').token).not.toBe(first.token);
      });
    });
  });
});
