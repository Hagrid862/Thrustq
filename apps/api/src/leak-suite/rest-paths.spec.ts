import { createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  apiErrorSchema,
  attachmentSchema,
  currentPictureSchema,
  currentUserSchema,
  githubIntegrationWithSecretSchema,
  userSessionListSchema,
} from '@thrustq/shared';
import { sentryIntegrationStateSchema } from '@thrustq/shared/sentry';
import { eq, isNotNull, ne } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { SessionService } from '../auth/session.service.js';
import {
  apiToken,
  documentVersion,
  githubAccount,
  issue,
  issueGitLink,
  project,
  pushDevice,
  pushSubscription,
  session,
} from '../database/schema.js';
import { createInvitationToken, hashInvitationToken } from '../invitation/invitation-token.js';
import { deriveUnsubscribeKey, signUnsubscribeToken } from '../notification-digest/unsubscribe-token.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createInvitation } from '../test/factories.js';
import { pngBytes } from '../test/pictures.js';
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

// Success criterion 2, the server's half (#211): the read paths that have a route of their own, as every kind of
// person. Pull is in `pull-paths.spec.ts`. The titles name the routes, and `coverage.spec.ts` checks that.
//
// The routes that return issues, comments, Activity or search results as JSON (#405) are in
// `issue-api-paths.spec.ts`; the web client still resolves a URL, an old ID and a search against its local copy, from
// pull. `coverage.spec.ts` fails when a route appears that the inventory in `paths.ts` doesn't know.

/** What the owner of W alone may read in the export: the rows of the world that the owner may receive. */
const exportedByOwner = (row: TrackedRow) =>
  row.workspace === 'W' &&
  row.to.includes('owner') &&
  ['team', 'project', 'issue', 'comment', 'document', 'document_comment'].includes(row.entity); // personal rows (saved views, markers) are not workspace data

describe.runIf(hasTestDatabase)('leak suite: routes that read workspace data', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let world: World;
  let token: string;

  beforeAll(async () => {
    app = await startApp(database.url);
    world = await createWorld(database.db, app);
    // A pending invitation to the private project S and one of the other workspace, each with an address to find.
    token = createInvitationToken();
    await createInvitation(database.db, {
      workspaceId: world.workspaceId,
      kind: 'link',
      tokenHash: hashInvitationToken(token),
      invitedById: world.people.owner,
      teamId: world.ids.teamT,
      projectId: world.ids.projectS,
    });
    const email = await createInvitation(database.db, {
      workspaceId: world.workspaceId,
      kind: 'email',
      email: 'zq-invitee@example.test',
      invitedById: world.people.owner,
      projectId: world.ids.projectS,
      teamId: world.ids.teamT,
    });
    expect(email.email).toBe('zq-invitee@example.test');
    await createInvitation(database.db, {
      workspaceId: world.otherWorkspaceId,
      kind: 'email',
      email: 'zq-foreign-invitee@example.test',
      invitedById: world.people.outsider,
    });
  });

  afterAll(() => app?.close());

  const as_ = (viewer: Viewer | null) => as(app, viewer ? world.people[viewer] : null);
  const label = (viewer: Viewer) => `${viewer} (${viewerKinds[viewer]})`;

  /** Every needle of every row of W the person may not receive. */
  const hiddenFrom = (viewer: Viewer) =>
    world.rows.filter((row) => row.workspace === 'W' && !row.to.includes(viewer)).flatMap((row) => row.needles);
  const expectNothingHidden = (viewer: Viewer, text: string) => {
    for (const needle of hiddenFrom(viewer)) expectAbsent(text, needle, label(viewer));
  };

  describe('GET /api/workspaces/{workspaceId}/export', () => {
    it('gives the owner everything the owner may see, and only this workspace', async () => {
      const response = await as_('owner').get(`/api/workspaces/${world.workspaceId}/export`);
      expect(response.status).toBe(200);
      for (const row of world.rows.filter(exportedByOwner)) {
        for (const needle of row.needles) expectPresent(response.text, needle, row.name);
      }
      for (const row of world.rows.filter((candidate) => candidate.workspace === 'X')) {
        for (const needle of row.needles) expectAbsent(response.text, needle, `${row.name} is another workspace's`);
        expectAbsent(response.text, row.id, 'answer');
      }
    });

    it('lists every relation of the workspace once for the owner, who sees both ends of each, and no one else’s', async () => {
      const response = await as_('owner').get(`/api/workspaces/${world.workspaceId}/export`);
      const listed = (JSON.parse(response.text) as { relations: { id: string }[] }).relations.map((row) => row.id);
      const expected = world.rows
        .filter((row) => row.workspace === 'W' && row.entity === 'issue_relation' && row.to.includes('owner'))
        .map((row) => row.id);
      expect(expected.length).toBeGreaterThan(3);
      expect(listed.sort()).toEqual(expected.sort());
    });

    it('gives no relation to a member who is not an owner: 403, and no relation id in the body', async () => {
      const relationIds = world.rows.filter((row) => row.entity === 'issue_relation').map((row) => row.id);
      expect(relationIds.length).toBeGreaterThan(3);
      for (const viewer of ['teamMember', 'projectMember', 'nonMember', 'otherTeamMember'] as const) {
        const response = await as_(viewer).get(`/api/workspaces/${world.workspaceId}/export`);
        expect(response.status, label(viewer)).toBe(403);
        for (const id of relationIds) expectAbsent(response.text, id, `${label(viewer)}: a relation`);
        expectAbsent(response.text, '"relations"', label(viewer));
      }
    });

    it('is refused to a member who is not an owner (403), whatever they may see, with nothing in the body', async () => {
      for (const viewer of ['teamMember', 'projectMember', 'nonMember', 'otherTeamMember'] as const) {
        const response = await as_(viewer).get(`/api/workspaces/${world.workspaceId}/export`);
        expect(response.status, label(viewer)).toBe(403);
        expect(apiErrorSchema.parse(response.body).code).toBe('forbidden');
        expectNothingHidden(viewer, response.text);
      }
    });

    it('answers 404, as for a workspace that does not exist, to a former owner, another workspace’s owner and a stranger', async () => {
      const missing = await as_('stranger').get('/api/workspaces/0193f500-0000-7000-8000-00000000dead/export');
      expect(missing.status).toBe(404);
      for (const viewer of ['former', 'outsider', 'stranger'] as const) {
        const response = await as_(viewer).get(`/api/workspaces/${world.workspaceId}/export`);
        expect(response.status, label(viewer)).toBe(404);
        expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
        expectNothingHidden(viewer, response.text);
      }
    });

    it('gives another workspace’s owner their own workspace and nothing of this one', async () => {
      const response = await as_('outsider').get(`/api/workspaces/${world.otherWorkspaceId}/export`);
      expect(response.status).toBe(200);
      expectPresent(response.text, 'zq-foreign-project', 'answer');
      for (const row of world.rows.filter((candidate) => candidate.workspace === 'W')) {
        for (const needle of row.needles) expectAbsent(response.text, needle, row.name);
        expectAbsent(response.text, row.id, `${row.name} id`);
      }
    });

    it('is refused without a session (401)', async () => {
      expect((await as_(null).get(`/api/workspaces/${world.workspaceId}/export`)).status).toBe(401);
    });
  });

  describe('GET /api/invitations', () => {
    it('lists the pending invitations to the owner only, and a member gets 403 whatever project they name', async () => {
      const list = await as_('owner').get('/api/invitations');
      expect(list.status).toBe(200);
      expectPresent(list.text, 'zq-invitee@example.test', 'answer');
      expectAbsent(list.text, 'zq-foreign-invitee', 'answer');

      for (const viewer of ['teamMember', 'projectMember', 'nonMember', 'otherTeamMember'] as const) {
        for (const query of [
          `?projectId=${world.ids.projectS}`,
          `?projectId=${world.ids.projectP}`,
          '?projectId=0193f500-0000-7000-8000-00000000dead',
        ]) {
          const response = await as_(viewer).get(`/api/invitations${query}`);
          // The same answer for a project that is there and a project that is not, so it confirms nothing.
          expect(response.status, `${label(viewer)} ${query}`).toBe(403);
          expectAbsent(response.text, 'zq-invitee', 'answer');
        }
      }
    });

    it('answers 404 to a former owner and a stranger, and shows another workspace’s owner only their own invitations', async () => {
      for (const viewer of ['former', 'stranger'] as const) {
        const response = await as_(viewer).get('/api/invitations');
        expect(response.status, label(viewer)).toBe(404);
        expectAbsent(response.text, 'zq-invitee', 'answer');
      }
      const own = await as_('outsider').get('/api/invitations');
      expect(own.status).toBe(200);
      expectPresent(own.text, 'zq-foreign-invitee', 'answer');
      expectAbsent(own.text, 'zq-invitee@example.test', 'answer');
      // Naming a project of W from X is not found, never an empty list.
      const naming = await as_('outsider').get(`/api/invitations?projectId=${world.ids.projectS}`);
      expect(naming.status).toBe(404);
      expectAbsent(naming.text, 'zq-secret', 'answer');
      // And the owner of W can't name X's.
      const foreignProject = world.rows.find((row) => row.workspace === 'X' && row.entity === 'project');
      expect((await as_('owner').get(`/api/invitations?projectId=${foreignProject?.id}`)).status).toBe(404);
    });
  });

  describe('POST /api/invitations/lookup', () => {
    it('shows the invitation, with the private project it leads to, to whoever holds the token: that is what the token is for', async () => {
      const response = await as_(null).post('/api/invitations/lookup', { token });
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        status: 'pending',
        invitation: { project: { name: 'Secret zq-secret-project' } },
      });
      // Nothing beyond what the invitee is shown: no issue, comment or other project, no member list, and a masked address.
      for (const row of world.rows.filter((candidate) =>
        ['issue', 'comment', 'project_member'].includes(candidate.entity),
      )) {
        for (const needle of row.needles) expectAbsent(response.text, needle, row.name);
        expectAbsent(response.text, row.id, 'answer');
      }
      expectAbsent(response.text, world.ids.projectP, 'answer');
    });

    it('answers a guessed token 404 and a used, revoked or expired one with a status only, naming nothing', async () => {
      const guessed = await as_('nonMember').post('/api/invitations/lookup', { token: createInvitationToken() });
      expect(guessed.status).toBe(404);
      expectNothingHidden('nonMember', guessed.text);
      for (const [column, value] of [
        ['acceptedAt', new Date()],
        ['revokedAt', new Date()],
        ['expiresAt', new Date(Date.now() - 1000)],
      ] as const) {
        const used = createInvitationToken();
        await createInvitation(database.db, {
          workspaceId: world.workspaceId,
          kind: 'link',
          tokenHash: hashInvitationToken(used),
          invitedById: world.people.owner,
          projectId: world.ids.projectS,
          teamId: world.ids.teamT,
          [column]: value,
        });
        const response = await as_(null).post('/api/invitations/lookup', { token: used });
        expect(response.status, column).toBe(200);
        expect(Object.keys(response.body as object), column).toEqual(['status']);
        expectAbsent(response.text, 'zq-secret', 'answer');
      }
    });
  });

  describe('POST /api/invitations/accept', () => {
    it('is refused without a session (401) and gives a guessed token nothing (404)', async () => {
      expect((await as_(null).post('/api/invitations/accept', { token })).status).toBe(401);
      const guessed = await as_('stranger').post('/api/invitations/accept', { token: createInvitationToken() });
      expect(guessed.status).toBe(404);
      expectNothingHidden('stranger', guessed.text);
    });
  });

  describe('POST /api/notifications/unsubscribe', () => {
    const key = deriveUnsubscribeKey({ SIGN_IN_CODE_SECRET: 'test-only-sign-in-code-secret-0123456789' });

    it('answers a genuine token with a status only, and a forged or foreign one with nothing about the world', async () => {
      const link = signUnsubscribeToken(key, { userId: world.people.nonMember, workspaceId: 'all', type: 'all' });
      const genuine = await as_(null).post(`/api/notifications/unsubscribe?token=${link}`, {});
      expect(genuine.status).toBe(200);
      expect(genuine.body).toEqual({ status: 'unsubscribed' });
      for (const row of world.rows) {
        for (const needle of row.needles) expectAbsent(genuine.text, needle, row.name);
        expectAbsent(genuine.text, row.id, 'answer');
      }
      // A link made for the person of another workspace, a member of a private project, or nobody: the same 404.
      for (const userId of [world.people.owner, world.people.outsider, world.people.projectMember]) {
        const forged = `v1.${userId}.all.all.${'A'.repeat(43)}`;
        const response = await as_(null).post(`/api/notifications/unsubscribe?token=${forged}`, {});
        expect(response.status).toBe(404);
        expectAbsent(response.text, 'zq-', 'answer');
      }
    });

    it('is not opened to a signed-in person by their session or by someone else’s user id', async () => {
      const own = signUnsubscribeToken(key, { userId: world.people.owner, workspaceId: 'all', type: 'all' });
      // The token, not the session, decides: the outsider holding the owner's link acts as that link says, and a
      // session without a link has nothing to act on.
      expect((await as_('outsider').post('/api/notifications/unsubscribe', {})).status).toBe(400);
      expect((await as_('outsider').post(`/api/notifications/unsubscribe?token=${own}`, {})).status).toBe(200);
    });
  });

  describe('GET /api/auth/sessions, DELETE /api/auth/sessions and DELETE /api/auth/sessions/{sessionId}', () => {
    it('lists only the person’s own sessions and ends only those, whatever their role in any workspace', async () => {
      const made = await Promise.all(
        viewers.map((viewer) =>
          database.db.transaction((tx) =>
            app.get(SessionService).create(tx, world.people[viewer], `zq-agent ${viewer}`),
          ),
        ),
      );
      expect(made).toHaveLength(viewers.length);
      const rows = await database.db.select({ id: session.id, userId: session.userId }).from(session);
      const sessionOf = (viewer: Viewer) => {
        const row = rows.find((candidate) => candidate.userId === world.people[viewer]);
        if (!row) throw new Error(`${viewer} has no session`);
        return row.id;
      };
      for (const viewer of viewers) {
        const response = await as_(viewer).get('/api/auth/sessions');
        expect(response.status, label(viewer)).toBe(200);
        const listed = userSessionListSchema.parse(response.body).sessions;
        expect(
          listed.map((row) => row.id),
          label(viewer),
        ).toEqual([sessionOf(viewer)]);
        expectNothingHidden(viewer, response.text);
        // Nobody else's session is theirs to end, not even the owner's to end a member's.
        for (const other of viewers.filter((candidate) => candidate !== viewer)) {
          const refused = await as_(viewer).delete(`/api/auth/sessions/${sessionOf(other)}`);
          expect(refused.status, `${label(viewer)} ending the session of ${other}`).toBe(404);
        }
      }
      expect((await as_(null).get('/api/auth/sessions')).status).toBe(401);
      expect((await as_(null).delete('/api/auth/sessions')).status).toBe(401);
      expect((await as_('teamMember').delete('/api/auth/sessions')).status).toBe(200);
      const revoked = await database.db
        .select({ userId: session.userId })
        .from(session)
        .where(isNotNull(session.revokedAt));
      expect(revoked.map((row) => row.userId)).toEqual([world.people.teamMember]);
    });
  });

  describe('GET /api/push/config, PUT /api/push/subscriptions and DELETE /api/push/subscriptions', () => {
    // This app has no VAPID keys, the default: `push/push.spec.ts` covers them with keys.
    it('says push is off to everyone signed in, takes no subscription, and removes only the person’s own', async () => {
      const [made] = await database.db
        .insert(session)
        .values({
          userId: world.people.teamMember,
          tokenHash: Buffer.alloc(32, 7),
          expiresAt: new Date(Date.now() + 60_000),
        })
        .returning({ id: session.id });
      const endpoint = 'https://push.example.com/send/zq-endpoint';
      await database.db.insert(pushSubscription).values({
        userId: world.people.teamMember,
        sessionId: made?.id as string,
        endpoint,
        p256dh: `B${'A'.repeat(86)}`,
        auth: 'A'.repeat(22),
      });
      const subscription = { endpoint, keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) } };
      const remove = (viewer: Viewer | null) => as_(viewer).delete('/api/push/subscriptions').send({ endpoint });
      for (const viewer of viewers) {
        const configured = await as_(viewer).get('/api/push/config');
        expect(configured.body, label(viewer)).toEqual({ public_key: null });
        const put = await as_(viewer).put('/api/push/subscriptions', subscription);
        expect(put.status, label(viewer)).toBe(404);
        expectAbsent(put.text, 'zq-', label(viewer));
        if (viewer === 'teamMember') continue;
        const removed = await remove(viewer);
        expect(removed.body, label(viewer)).toEqual({ status: 'unsubscribed' });
        expect(await database.db.select().from(pushSubscription), label(viewer)).toHaveLength(1);
      }
      expect((await as_(null).get('/api/push/config')).status).toBe(401);
      expect((await as_(null).put('/api/push/subscriptions', subscription)).status).toBe(401);
      expect((await remove(null)).status).toBe(401);
      expect((await remove('teamMember')).status).toBe(200);
      expect(await database.db.select().from(pushSubscription)).toEqual([]);
      await database.db.delete(session).where(eq(session.id, made?.id as string));
    });
  });

  describe('GET /api/push/devices/config, PUT /api/push/devices and DELETE /api/push/devices', () => {
    // This app has no device push keys, the default: `push/push-device.spec.ts` covers them with keys.
    it('says push is off to everyone signed in, takes no device of a session, and removes only the person’s own', async () => {
      const [made] = await database.db
        .insert(apiToken)
        .values({
          userId: world.people.teamMember,
          workspaceId: world.workspaceId,
          name: 'phone',
          tokenHash: Buffer.alloc(32, 9),
          scope: 'read_write',
          expiresAt: new Date(Date.now() + 60_000),
        })
        .returning({ id: apiToken.id });
      const token = 'zq-device-token-0000';
      await database.db.insert(pushDevice).values({
        userId: world.people.teamMember,
        apiTokenId: made?.id as string,
        platform: 'android',
        token,
      });
      const remove = (viewer: Viewer | null) => as_(viewer).delete('/api/push/devices').send({ token });
      for (const viewer of viewers) {
        const configured = await as_(viewer).get('/api/push/devices/config');
        expect(configured.body, label(viewer)).toEqual({ ios: false, android: false });
        const put = await as_(viewer).put('/api/push/devices', { platform: 'android', token });
        expect(put.status, label(viewer)).toBe(403);
        expectAbsent(put.text, 'zq-', label(viewer));
        if (viewer === 'teamMember') continue;
        const removed = await remove(viewer);
        expect(removed.body, label(viewer)).toEqual({ status: 'removed' });
        expect(await database.db.select().from(pushDevice), label(viewer)).toHaveLength(1);
      }
      expect((await as_(null).get('/api/push/devices/config')).status).toBe(401);
      expect((await as_(null).put('/api/push/devices', { platform: 'android', token })).status).toBe(401);
      expect((await remove(null)).status).toBe(401);
      expect((await remove('teamMember')).status).toBe(200);
      expect(await database.db.select().from(pushDevice)).toEqual([]);
      await database.db.delete(apiToken).where(eq(apiToken.id, made?.id as string));
    });
  });

  describe('POST /api/issues/{issueId}/attachments, POST /api/workspaces/{workspaceId}/attachments, GET /api/attachments/{attachmentId} and DELETE /api/attachments/{attachmentId}', () => {
    const inW = (viewer: Viewer) =>
      ['owner', 'teamMember', 'projectMember', 'nonMember', 'otherTeamMember'].includes(viewer);
    const add = (viewer: Viewer | null, path: string) => {
      const call = request(app.getHttpServer()).post(path).set('Content-Type', 'application/octet-stream');
      if (viewer) call.set(TEST_USER_HEADER, world.people[viewer]);
      return call.send('zq-file-bytes');
    };
    const idOf = (body: unknown) => attachmentSchema.parse(body).id;
    const onIssue = (issueId: string) => `/api/issues/${issueId}/attachments`;

    it('lets a file be added and read by exactly those who may see its issue', async () => {
      // Each issue with who sees it now: the moved ones go by where they are.
      const issues = {
        P: world.ids.issueP,
        S: world.ids.issueS,
        B: world.ids.issueB,
        'S moved to P': world.ids.issueSToP,
        'P moved to S': world.ids.issuePToS,
      };
      for (const [name, issueId] of Object.entries(issues)) {
        const file = idOf((await add('owner', onIssue(issueId)).expect(201)).body);
        for (const viewer of viewers) {
          const sees = (await as_(viewer).get(`/api/issues/${issueId}`)).status === 200;
          const answer = await as_(viewer).get(`/api/attachments/${file}`);
          expect(answer.status, `${label(viewer)} reading a file of ${name}`).toBe(sees ? 200 : 404);
          expect((await add(viewer, onIssue(issueId))).status, `${label(viewer)} adding to ${name}`).toBe(
            sees ? 201 : 404,
          );
        }
        expect((await as_(null).get(`/api/attachments/${file}`)).status).toBe(401);
        expect((await add(null, onIssue(issueId))).status).toBe(401);
      }
      // A guess is the same answer as a file that may not be seen.
      expect((await as_('owner').get(`/api/attachments/${world.workspaceId}`)).status).toBe(404);
    });

    it('lets only a current member add a file to a workspace, and only that person read or delete it', async () => {
      const path = `/api/workspaces/${world.workspaceId}/attachments`;
      for (const viewer of viewers) {
        expect((await add(viewer, path)).status, label(viewer)).toBe(inW(viewer) ? 201 : 404);
      }
      expect((await add(null, path)).status).toBe(401);
      const file = idOf((await add('teamMember', path).expect(201)).body);
      for (const viewer of viewers) {
        const mine = viewer === 'teamMember';
        expect((await as_(viewer).get(`/api/attachments/${file}`)).status, label(viewer)).toBe(mine ? 200 : 404);
        if (!mine) expect((await as_(viewer).delete(`/api/attachments/${file}`)).status, label(viewer)).toBe(404);
      }
      expect((await as_(null).delete(`/api/attachments/${file}`)).status).toBe(401);
      expect((await as_('teamMember').delete(`/api/attachments/${file}`)).status).toBe(200);
    });

    it('lets only who sees the issue delete its file, and of them only its adder or an owner', async () => {
      for (const viewer of viewers) {
        const file = idOf((await add('owner', onIssue(world.ids.issueS)).expect(201)).body);
        const sees = (await as_(viewer).get(`/api/attachments/${file}`)).status === 200;
        const status = (await as_(viewer).delete(`/api/attachments/${file}`)).status;
        expect(status, label(viewer)).toBe(!sees ? 404 : viewer === 'owner' ? 200 : 403);
      }
    });
  });

  describe('POST /api/documents/{documentId}/attachments, GET /api/documents/{documentId}/versions, GET /api/documents/{documentId}/versions/{versionId} and GET /api/workspaces/{workspaceId}/documents/trash', () => {
    /** Each document of the world, with who sees it. */
    const documents = () => world.rows.filter((row) => row.entity === 'document' && row.workspace === 'W');
    const addTo = (viewer: Viewer | null, documentId: string) => {
      const call = request(app.getHttpServer())
        .post(`/api/documents/${documentId}/attachments`)
        .set('Content-Type', 'application/octet-stream');
      if (viewer) call.set(TEST_USER_HEADER, world.people[viewer]);
      return call.send('zq-file-bytes');
    };

    it('lets a file be added to a document and read by exactly those who see it', async () => {
      for (const row of documents().filter((entry) => entry.to.length > 0 && !entry.name.includes('archived'))) {
        const file = attachmentSchema.parse((await addTo('owner', row.id).expect(201)).body).id;
        for (const viewer of viewers) {
          const sees = row.to.includes(viewer);
          const read = await as_(viewer).get(`/api/attachments/${file}`);
          expect(read.status, `${label(viewer)} reading a file of ${row.name}`).toBe(sees ? 200 : 404);
          expect((await addTo(viewer, row.id)).status, `${label(viewer)} adding to ${row.name}`).toBe(sees ? 201 : 404);
        }
        expect((await addTo(null, row.id)).status).toBe(401);
      }
    });

    it('gives the history of a document to exactly those who see it, and none of one in the trash', async () => {
      // A save of the owner's, so that the documents of the world have a version to guess at.
      const planted = new Map<string, string>();
      for (const row of documents()) {
        const [version] = await database.db
          .insert(documentVersion)
          .values({
            documentId: row.id,
            title: 'zq-version-title',
            content: 'zq-version-text',
            authorId: world.people.owner,
          })
          .returning({ id: documentVersion.id });
        planted.set(row.id, version?.id ?? '');
      }
      for (const row of documents()) {
        for (const viewer of viewers) {
          const sees = row.to.includes(viewer);
          for (const path of [
            `/api/documents/${row.id}/versions`,
            `/api/documents/${row.id}/versions/${planted.get(row.id)}`,
          ]) {
            const answer = await as_(viewer).get(path);
            expect(answer.status, `${label(viewer)} on ${row.name}`).toBe(sees ? 200 : 404);
            if (!sees) expectAbsent(answer.text, 'zq-version', `${label(viewer)} on ${row.name}`);
          }
        }
        expect((await as_(null).get(`/api/documents/${row.id}/versions`)).status).toBe(401);
      }
      // A version is read only under its own document.
      const other = planted.get(world.ids.documentS);
      expect((await as_('owner').get(`/api/documents/${world.ids.documentP}/versions/${other}`)).status).toBe(404);
    });

    it('lists in the trash only what the person sees the place of', async () => {
      const path = `/api/workspaces/${world.workspaceId}/documents/trash`;
      for (const viewer of viewers) {
        const answer = await as_(viewer).get(path);
        const member = ['owner', 'teamMember', 'projectMember', 'nonMember', 'otherTeamMember'].includes(viewer);
        expect(answer.status, label(viewer)).toBe(member ? 200 : 404);
        const sees = ['owner', 'teamMember', 'projectMember'].includes(viewer);
        if (sees) expectPresent(answer.text, 'zq-document-trashed', label(viewer));
        else expectAbsent(answer.text, 'zq-document-trashed', label(viewer));
      }
      expect((await as_(null).get(path)).status).toBe(401);
    });
  });

  describe('PUT /api/me/avatar, DELETE /api/me/avatar, PUT /api/workspaces/{workspaceId}/logo, DELETE /api/workspaces/{workspaceId}/logo and GET /api/pictures/{pictureId}', () => {
    const inW = (viewer: Viewer) =>
      ['owner', 'teamMember', 'projectMember', 'nonMember', 'otherTeamMember'].includes(viewer);
    /** Who is or was in W, so their picture is named there. */
    const namedInW = (viewer: Viewer) => inW(viewer) || viewer === 'former';
    const put = (viewer: Viewer | null, path: string) => {
      const call = request(app.getHttpServer()).put(path).set('Content-Type', 'image/png');
      if (viewer) call.set(TEST_USER_HEADER, world.people[viewer]);
      return call.send(pngBytes());
    };
    const idOf = (body: unknown) => currentPictureSchema.parse(body).pictureId as string;
    const logoPath = () => `/api/workspaces/${world.workspaceId}/logo`;

    it('gives a logo to the workspace’s members only, and an avatar to its person and those who share a workspace', async () => {
      const logo = idOf((await put('owner', logoPath()).expect(200)).body);
      const foreignLogo = idOf(
        (await put('outsider', `/api/workspaces/${world.otherWorkspaceId}/logo`).expect(200)).body,
      );
      const avatars = new Map<Viewer, string>();
      for (const viewer of viewers) {
        avatars.set(viewer, idOf((await put(viewer, '/api/me/avatar').expect(200)).body));
      }
      const status = async (viewer: Viewer, id: string) => (await as_(viewer).get(`/api/pictures/${id}`)).status;

      for (const viewer of viewers) {
        expect(await status(viewer, logo), `${label(viewer)}: the logo`).toBe(inW(viewer) ? 200 : 404);
        expect(await status(viewer, foreignLogo), `${label(viewer)}: the other logo`).toBe(
          viewer === 'outsider' ? 200 : 404,
        );
        for (const [person, id] of avatars) {
          const may = person === viewer || (inW(viewer) && namedInW(person));
          expect(await status(viewer, id), `${label(viewer)}: the avatar of ${person}`).toBe(may ? 200 : 404);
        }
      }
      expect((await as_(null).get(`/api/pictures/${logo}`)).status).toBe(401);
      // A guess is the same answer as a picture that may not be seen.
      expect((await as_('owner').get(`/api/pictures/${world.workspaceId}`)).status).toBe(404);
    });

    it('lets only an owner of the workspace change its logo, and only a person their own avatar', async () => {
      for (const viewer of viewers) {
        const expected = inW(viewer) ? 403 : 404;
        if (viewer !== 'owner') {
          expect((await put(viewer, logoPath())).status, `${label(viewer)} setting the logo`).toBe(expected);
          expect((await as_(viewer).delete(logoPath())).status, `${label(viewer)} removing the logo`).toBe(expected);
        }
        // The route names nobody: it is always the caller's own.
        expect((await as_(viewer).delete('/api/me/avatar')).status, label(viewer)).toBe(200);
      }
      expect((await put(null, logoPath())).status).toBe(401);
      expect((await put(null, '/api/me/avatar')).status).toBe(401);
      expect((await as_(null).delete('/api/me/avatar')).status).toBe(401);
      expect((await as_(null).delete(logoPath())).status).toBe(401);
      expect((await as_('owner').delete(logoPath())).status).toBe(200);
    });
  });

  // What an open stream is told is tested in `live/live.spec.ts`.
  describe('GET /api/live', () => {
    it('refuses nobody, a person outside the workspace and a workspace that is not there', async () => {
      const path = `/api/live?workspace_id=${world.workspaceId}`;
      expect((await as_(null).get(path)).status).toBe(401);
      expect((await as_('outsider').get(path)).status).toBe(404);
      expect((await as_('former').get(path)).status).toBe(404);
      expect((await as_('stranger').get(path)).status).toBe(404);
      expect((await as_('owner').get(`/api/live?workspace_id=${world.otherWorkspaceId}`)).status).toBe(404);
    });
  });

  describe('GET /api/auth/me', () => {
    it('names the person’s own workspace and role, and never another workspace’s, a former one’s or a private row', async () => {
      for (const viewer of viewers) {
        const response = await as_(viewer).get('/api/auth/me');
        expect(response.status, label(viewer)).toBe(200);
        const me = currentUserSchema.parse(response.body);
        const inW = ['owner', 'teamMember', 'projectMember', 'nonMember', 'otherTeamMember'].includes(viewer);
        if (inW) expect(me.workspace?.id, label(viewer)).toBe(world.workspaceId);
        else if (viewer === 'outsider') expect(me.workspace?.id).toBe(world.otherWorkspaceId);
        else expect(me.workspace, `${label(viewer)} has no current workspace`).toBeNull();
        expectNothingHidden(viewer, response.text);
        if (viewer !== 'outsider') expectAbsent(response.text, 'zq-foreign', 'answer');
      }
    });
  });

  describe('POST /api/integrations/github/{integrationId}/webhook', () => {
    it('writes only in the integration’s workspace, and answers nothing about any issue', async () => {
      const connect = async (viewer: Viewer) => {
        const response = await as_(viewer).post('/api/integrations/github');
        expect(response.status, label(viewer)).toBe(201);
        const { integration, secret } = githubIntegrationWithSecretSchema.parse(response.body);
        return { path: new URL(integration.webhookUrl).pathname, secret };
      };
      // Workspace X, whose owner names everything of W it can think of.
      const theirs = await connect('outsider');
      const words = world.rows.filter((row) => row.workspace === 'W').flatMap((row) => row.needles);
      const keys = (await database.db.select({ prefix: project.prefix, id: project.id }).from(project)).flatMap(
        ({ prefix }) => [1, 2, 3, 4, 5].map((number) => `${prefix}-${number}`),
      );
      const payload = JSON.stringify({
        action: 'closed',
        repository: { full_name: 'acme/app', default_branch: 'main' },
        pull_request: {
          number: 77,
          title: 'zq-hostile',
          body: `fixes ${keys.join(', ')}`,
          state: 'closed',
          merged: true,
          html_url: 'https://github.com/acme/app/pull/77',
          updated_at: '2026-06-01T00:00:00Z',
          user: { login: 'someone' },
          head: { ref: 'x' },
          base: { ref: 'main' },
        },
      });
      const ofW = () =>
        database.db
          .select({ id: issue.id, status: issue.status })
          .from(issue)
          .innerJoin(project, eq(project.id, issue.projectId))
          .where(eq(project.workspaceId, world.workspaceId))
          .orderBy(issue.id);
      const linksOfW = () =>
        database.db.select().from(issueGitLink).where(eq(issueGitLink.workspaceId, world.workspaceId));
      const before = { issues: await ofW(), links: await linksOfW() };

      const send = (path: string, secret: string) =>
        as_(null)
          .raw(path, payload)
          .set('content-type', 'application/json')
          .set('x-github-event', 'pull_request')
          .set('x-hub-signature-256', `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`);
      const accepted = await send(theirs.path, theirs.secret);
      expect(accepted.status).toBe(200);
      expect(accepted.body).toEqual({ status: 'ok' });
      for (const needle of words) expectAbsent(accepted.text, needle, 'answer');

      // And W's own endpoint doesn't take X's secret.
      const ours = await connect('owner');
      expect((await send(ours.path, theirs.secret)).status).toBe(401);
      expect({ issues: await ofW(), links: await linksOfW() }).toEqual(before);
    });
  });

  describe('POST /api/integrations/gitlab/{integrationId}/webhook', () => {
    it('writes only in the integration’s workspace, and answers nothing about any issue', async () => {
      const read = async (viewer: Viewer) => {
        // The workspaces are connected by the GitHub test above.
        const response = await as_(viewer).post('/api/integrations/github/rotate-secret');
        expect(response.status, label(viewer)).toBe(200);
        const { integration, gitlabToken } = githubIntegrationWithSecretSchema.parse(response.body);
        return { path: new URL(integration.gitlabWebhookUrl).pathname, token: gitlabToken };
      };
      const theirs = await read('outsider');
      const ours = await read('owner');
      const keys = (await database.db.select({ prefix: project.prefix, id: project.id }).from(project)).flatMap(
        ({ prefix }) => [1, 2, 3, 4, 5].map((number) => `${prefix}-${number}`),
      );
      const payload = JSON.stringify({
        ref: 'refs/heads/main',
        after: 'a'.repeat(40),
        project: { path_with_namespace: 'acme/app', web_url: 'https://gitlab.com/acme/app', default_branch: 'main' },
        commits: [
          { id: 'a'.repeat(40), message: `zq-hostile fixes ${keys.join(', ')}`, url: 'https://gitlab.com/acme/app' },
        ],
      });
      const linksOfW = () =>
        database.db.select().from(issueGitLink).where(eq(issueGitLink.workspaceId, world.workspaceId));
      const before = await linksOfW();
      const send = (path: string, token: string) =>
        as_(null)
          .raw(path, payload)
          .set('content-type', 'application/json')
          .set('x-gitlab-event', 'Push Hook')
          .set('x-gitlab-token', token);
      const accepted = await send(theirs.path, theirs.token);
      expect(accepted.status).toBe(200);
      expect(accepted.body).toEqual({ status: 'ok' });
      // W's own endpoint doesn't take X's token.
      expect((await send(ours.path, theirs.token)).status).toBe(401);
      expect(await linksOfW()).toEqual(before);
    });
  });

  describe('POST /api/integrations/github-app/{workspaceId}/webhook', () => {
    it('answers an unsigned delivery alike for a workspace with no app and for none', async () => {
      const payload = JSON.stringify({ zen: 'zq' });
      for (const workspaceId of [world.workspaceId, world.otherWorkspaceId, uuid7()]) {
        const answer = await as_(null)
          .raw(`/api/integrations/github-app/${workspaceId}/webhook`, payload)
          .set('content-type', 'application/json')
          .set('x-github-event', 'ping')
          .set('x-hub-signature-256', `sha256=${createHmac('sha256', 'zq').update(payload).digest('hex')}`);
        expect(answer.status, workspaceId).toBe(401);
        expect(answer.body.message).toBe('The signature does not match');
      }
    });
  });

  describe('GET /api/me/github-account, POST /api/me/github-account, DELETE /api/me/github-account and POST /api/me/github-account/authorize', () => {
    it('serves only the members of the workspace named, each their own account', async () => {
      const at = `/api/me/github-account?workspace_id=${world.workspaceId}`;
      const authorize = `/api/me/github-account/authorize?workspace_id=${world.workspaceId}`;
      const code = { code: 'zq', state: 'z'.repeat(43) };
      await database.db.insert(githubAccount).values({
        workspaceId: world.workspaceId,
        userId: world.people.teamMember,
        githubUserId: 5,
        login: 'zq-login',
      });
      for (const viewer of viewers) {
        const inW = ['owner', 'teamMember', 'projectMember', 'nonMember', 'otherTeamMember'].includes(viewer);
        const read = await as_(viewer).get(at);
        expect(read.status, label(viewer)).toBe(inW ? 200 : 404);
        if (viewer !== 'teamMember') expectAbsent(read.text, 'zq-login', `${label(viewer)}, another’s account`);
        // The workspace has no app: there is nothing to sign in through, and no state to take.
        expect((await as_(viewer).post(authorize)).status, label(viewer)).toBe(404);
        expect((await as_(viewer).post(at, code)).status, label(viewer)).toBe(inW ? 400 : 404);
        if (viewer !== 'teamMember') expect((await as_(viewer).delete(at)).status).toBe(inW ? 200 : 404);
      }
      expect((await as_(null).get(at)).status).toBe(401);
      const [kept] = await database.db.select().from(githubAccount).where(eq(githubAccount.login, 'zq-login'));
      expect(kept?.userId).toBe(world.people.teamMember);
    });
  });

  describe('POST /api/integrations/sentry/{integrationId}/webhook', () => {
    it('makes an issue only in the integration’s workspace, and answers nothing about it', async () => {
      const secret = 'zq-sentry-client-secret-of-x';
      const [own] = await database.db
        .select({ id: project.id })
        .from(project)
        .where(ne(project.workspaceId, world.workspaceId))
        .limit(1);
      const saved = await as_('outsider').put('/api/integrations/sentry', {
        projectId: own?.id,
        clientSecret: secret,
      });
      expect(saved.status, saved.text).toBe(200);
      const { integration } = sentryIntegrationStateSchema.parse(saved.body);
      const issuesOfW = () =>
        database.db
          .select({ id: issue.id })
          .from(issue)
          .innerJoin(project, eq(project.id, issue.projectId))
          .where(eq(project.workspaceId, world.workspaceId));
      const before = await issuesOfW();
      const payload = JSON.stringify({
        action: 'triggered',
        data: { event: { issue_id: '1', title: 'zq-hostile' } },
      });
      const answer = await as_(null)
        .raw(new URL(integration?.webhookUrl ?? '').pathname, payload)
        .set('content-type', 'application/json')
        .set('sentry-hook-resource', 'event_alert')
        .set('sentry-hook-signature', createHmac('sha256', secret).update(payload).digest('hex'));
      expect(answer.status).toBe(200);
      expect(answer.body).toEqual({ status: 'ok' });
      expect(await issuesOfW()).toEqual(before);
    });
  });
});
