import type { INestApplication } from '@nestjs/common';
import { apiErrorSchema } from '@thrustq/shared';
import { and, eq, gt } from 'drizzle-orm';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assignmentMarker,
  change,
  githubApp,
  githubSync,
  issueImport,
  notification,
  pageNotification,
  webhook,
  webhookDelivery,
  workspace,
  workspaceCounter,
} from '../database/schema.js';
import { notImplementedMutations } from '../sync/handlers/index.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createInvitation } from '../test/factories.js';
import { ownerCases } from './owner-cases.js';
import {
  as,
  createWorld,
  expectAbsent,
  notificationNamed,
  push,
  startApp,
  uuid7,
  type Viewer,
  viewerKinds,
  viewers,
  type World,
} from './world.js';

// "A member can't perform owner actions" (success criterion 2, #211): every owner endpoint of the OpenAPI contract
// and every owner mutation of the registry, sent by every kind of person. The owner gets through. Anyone else is
// refused and writes nothing: `forbidden` when they may see what the action names, `not_found` when they may not (the
// same answer as for something that doesn't exist), 404 for the whole request when they are not in the workspace.
//
// The titles of the endpoint tests name the routes, and `coverage.spec.ts` checks that every route of the contract is
// named here or in `rest-paths.spec.ts`, and every owner mutation has a case in `owner-cases.ts`.

/** Whether the mutation has a handler on the code under test: a leak test of a mutation that ships later waits for it. */
const built = (name: string) => !(notImplementedMutations as readonly string[]).includes(name);

const MEMBERS = ['teamMember', 'projectMember', 'nonMember', 'otherTeamMember'] as const;
const OUTSIDE_THE_WORKSPACE = ['former', 'outsider', 'stranger'] as const;
const CURRENT: readonly Viewer[] = ['owner', ...MEMBERS];

describe.runIf(hasTestDatabase)('leak suite: owner actions', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let world: World;

  beforeAll(async () => {
    app = await startApp(database.url);
    world = await createWorld(database.db, app);
  });
  afterAll(() => app?.close());

  const client = (viewer: Viewer | null) => as(app, viewer ? world.people[viewer] : null);
  const label = (viewer: Viewer) => `${viewer} (${viewerKinds[viewer]})`;

  /** How far the change log has gone: an applied mutation, even a no-op change, moves it. */
  const lastSeq = async () =>
    (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, world.workspaceId)))[0]
      ?.lastSeq;
  const workspaceName = async () =>
    (await database.db.select().from(workspace).where(eq(workspace.id, world.workspaceId)))[0]?.name;

  /** The secrets the owner was given for the webhooks of W (#440): they must be in no other answer. */
  const webhookSecrets: string[] = [];

  describe('owner endpoints', () => {
    interface EndpointCase {
      /** The route as the contract names it. */
      readonly route: string;
      readonly send: (who: ReturnType<typeof client>, world: World) => request.Test;
      /** What the owner gets. */
      readonly ok: number;
      /** Who gets 403 rather than 404: a member who may see what the request names (the role is checked first). */
      readonly sees: readonly Viewer[];
      /** Whether the request names a row of W, so that the owner of another workspace gets 404 for it. */
      readonly namesRow: boolean;
      /** Run before the owner's own request. */
      readonly before?: () => Promise<unknown>;
    }

    // The imports the routes below act on, each at the step its request takes.
    const imports = { read: '', scan: '', start: '', cancel: '' };
    const importUrl = (w: World, path = '') => `/api/imports${path}?workspace_id=${w.workspaceId}`;
    beforeAll(async () => {
      const made = await database.db
        .insert(issueImport)
        .values(
          (['done', 'connected', 'ready', 'connected'] as const).map((status) => ({
            workspaceId: world.workspaceId,
            createdBy: world.people.owner,
            source: 'github' as const,
            status,
            containers: [{ id: 'acme/web', name: 'acme/web', private: true }],
            containerId: status === 'ready' ? 'acme/web' : null,
            tokenEncrypted: status === 'done' ? null : Buffer.from('not a token'),
            tokenExpiresAt: status === 'done' ? null : new Date(Date.now() + 3_600_000),
          })),
        )
        .returning({ id: issueImport.id });
      [imports.read, imports.scan, imports.start, imports.cancel] = made.map((row) => row.id) as [
        string,
        string,
        string,
        string,
      ];
    });

    const cases: readonly EndpointCase[] = [
      // The owner's list of files (#776).
      {
        route: 'GET /api/workspaces/{workspaceId}/attachments',
        send: (who, w) => who.get(`/api/workspaces/${w.workspaceId}/attachments`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      // Emptying the trash early (#776). Nothing of the world is in the trash, so the owner removes nothing.
      {
        route: 'POST /api/workspaces/{workspaceId}/trash/purge',
        send: (who, w) => who.post(`/api/workspaces/${w.workspaceId}/trash/purge`, {}),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      // The import from GitHub and Linear (#57).
      {
        route: 'GET /api/imports',
        send: (who, w) => who.get(importUrl(w)),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'GET /api/imports/{importId}',
        send: (who, w) => who.get(importUrl(w, `/${imports.read}`)),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'POST /api/imports/{importId}/scan',
        send: (who, w) => who.post(importUrl(w, `/${imports.scan}/scan`), { containerId: 'acme/web' }),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'POST /api/imports/{importId}/start',
        send: (who, w) =>
          who.post(importUrl(w, `/${imports.start}/start`), {
            projectId: w.ids.projectP,
            statuses: [],
            labels: [],
            people: [],
          }),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
        // One import of a workspace runs at a time: the one the scan above queued makes room.
        before: () =>
          database.db
            .update(issueImport)
            .set({ status: 'canceled', tokenEncrypted: null })
            .where(eq(issueImport.id, imports.scan)),
      },
      {
        route: 'POST /api/imports/{importId}/cancel',
        send: (who, w) => who.post(importUrl(w, `/${imports.cancel}/cancel`), {}),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      // Last of the five: a new import ends the drafts of the workspace.
      {
        route: 'POST /api/imports',
        send: (who, w) => who.post(importUrl(w), { source: 'github', token: 'zq-leak-import-token' }),
        ok: 201,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'POST /api/invitations',
        send: (who, w) =>
          who.post('/api/invitations', { emails: ['zq-leak-invitee@example.test'], projectId: w.ids.projectS }),
        ok: 201,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'POST /api/invitations/link',
        send: (who, w) => who.post('/api/invitations/link', { projectId: w.ids.projectS }),
        ok: 201,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'GET /api/invitations',
        send: (who, w) => who.get(`/api/invitations?projectId=${w.ids.projectS}`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'DELETE /api/invitations/{invitationId}',
        send: (who) => who.delete(`/api/invitations/${pendingInvitationId}`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'GET /api/workspaces/{workspaceId}/members/{userId}/removal-impact',
        send: (who, w) => who.get(`/api/workspaces/${w.workspaceId}/members/${w.people.nonMember}/removal-impact`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      // Webhook management (#440). Every route is owner-only; the ones that name a row of W are 404 for W's strangers.
      {
        route: 'POST /api/webhooks',
        send: (who, w) =>
          who.post('/api/webhooks', { url: webhookUrl, events: ['issue.created'], teamId: w.ids.teamT }),
        ok: 201,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'GET /api/webhooks',
        send: (who) => who.get('/api/webhooks'),
        ok: 200,
        sees: CURRENT,
        // Names no row: another workspace's owner gets their own (empty) list, and `webhook lists` below shows it is empty.
        namesRow: false,
      },
      {
        route: 'PATCH /api/webhooks/{webhookId}',
        send: (who) => who.patch(`/api/webhooks/${webhooks.update}`, { enabled: false }),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'DELETE /api/webhooks/{webhookId}',
        send: (who) => who.delete(`/api/webhooks/${webhooks.remove}`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'POST /api/webhooks/{webhookId}/rotate-secret',
        send: (who) => who.post(`/api/webhooks/${webhooks.rotate}/rotate-secret`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      // The delivery log, the test event, the redelivery and the takeover (#446): the same rule, and the same four rows.
      {
        route: 'GET /api/webhooks/{webhookId}/deliveries',
        send: (who) => who.get(`/api/webhooks/${webhooks.deliveries}/deliveries`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'POST /api/webhooks/{webhookId}/ping',
        send: (who) => who.post(`/api/webhooks/${webhooks.ping}/ping`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'POST /api/webhooks/{webhookId}/deliveries/{deliveryId}/redeliver',
        send: (who) => who.post(`/api/webhooks/${webhooks.redeliver}/deliveries/${deliveryOfRedeliver}/redeliver`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'POST /api/webhooks/{webhookId}/take-over',
        send: (who) => who.post(`/api/webhooks/${webhooks.takeOver}/take-over`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      // The GitHub integration (#693). In this order: the owner connects, changes and disconnects it.
      {
        route: 'POST /api/integrations/github',
        send: (who) => who.post('/api/integrations/github'),
        ok: 201,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'GET /api/integrations/github',
        send: (who) => who.get('/api/integrations/github'),
        ok: 200,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'PATCH /api/integrations/github',
        send: (who) => who.patch('/api/integrations/github', { linkCommits: false }),
        ok: 200,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'POST /api/integrations/github/rotate-secret',
        send: (who) => who.post('/api/integrations/github/rotate-secret'),
        ok: 200,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'DELETE /api/integrations/github',
        send: (who) => who.delete('/api/integrations/github'),
        ok: 200,
        sees: CURRENT,
        namesRow: false,
      },
      // The GitHub App. W has one, seeded below, whose keys can't be read, so nothing is ever asked of GitHub.
      {
        route: 'GET /api/integrations/github-app',
        send: (who) => who.get('/api/integrations/github-app'),
        ok: 200,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'POST /api/integrations/github-app/manifest',
        send: (who) => who.post('/api/integrations/github-app/manifest', {}),
        ok: 409,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'POST /api/integrations/github-app/conversion',
        send: (who) => who.post('/api/integrations/github-app/conversion', { code: 'zq', state: 'z'.repeat(43) }),
        ok: 400,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'PATCH /api/integrations/github-app',
        send: (who) => who.patch('/api/integrations/github-app', { linkComments: false }),
        ok: 200,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'POST /api/integrations/github-app/take-over',
        send: (who) => who.post('/api/integrations/github-app/take-over'),
        ok: 200,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'GET /api/integrations/github-app/installations',
        send: (who) => who.get('/api/integrations/github-app/installations'),
        ok: 409,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'POST /api/integrations/github-app/syncs',
        send: (who, w) =>
          who.post('/api/integrations/github-app/syncs', {
            installationId: 1,
            repositoryId: 1,
            projectId: w.ids.projectS,
            direction: 'import',
          }),
        ok: 409,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'POST /api/integrations/github-app/syncs/{syncId}/resume',
        send: (who) => who.post(`/api/integrations/github-app/syncs/${githubSyncId}/resume`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'DELETE /api/integrations/github-app/syncs/{syncId}',
        send: (who) => who.delete(`/api/integrations/github-app/syncs/${githubSyncId}`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'DELETE /api/integrations/github-app',
        send: (who) => who.delete('/api/integrations/github-app'),
        ok: 200,
        sees: CURRENT,
        namesRow: false,
      },
      // The Sentry integration (#707): the owner connects it to a project, reads and disconnects it.
      {
        route: 'PUT /api/integrations/sentry',
        send: (who, w) =>
          who.put('/api/integrations/sentry', { projectId: w.ids.projectS, clientSecret: 'zq-sentry-client-secret' }),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'GET /api/integrations/sentry',
        send: (who) => who.get('/api/integrations/sentry'),
        ok: 200,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'DELETE /api/integrations/sentry',
        send: (who) => who.delete('/api/integrations/sentry'),
        ok: 200,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'PUT /api/git/settings',
        send: (who) => who.put('/api/git/settings', { branchFormat: 'zq-leak/{key}' }),
        ok: 200,
        sees: CURRENT,
        namesRow: false,
      },
      {
        route: 'GET /api/teams/{teamId}/git-automation',
        send: (who, w) => who.get(`/api/teams/${w.ids.teamT}/git-automation`),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'PUT /api/teams/{teamId}/git-automation',
        send: (who, w) =>
          who.put(`/api/teams/${w.ids.teamT}/git-automation`, {
            draft: 'none',
            open: 'in_progress',
            review: 'in_review',
            merged: 'done',
            branchRules: [],
          }),
        ok: 200,
        sees: CURRENT,
        namesRow: true,
      },
      {
        route: 'GET /api/teams/{teamId}/members/{userId}/removal-impact',
        send: (who, w) => who.get(`/api/teams/${w.ids.teamT}/members/${w.people.teamMember}/removal-impact`),
        ok: 200,
        // The team is looked up first: someone who can't see it gets 404, someone who can gets 403.
        sees: ['owner', 'teamMember', 'projectMember'],
        namesRow: true,
      },
      // A team's new status (#776): the settings' own check, `team_status.create`.
      {
        route: 'POST /api/workspaces/{workspaceId}/teams/{teamId}/statuses',
        send: (who, w) =>
          who.post(`/api/workspaces/${w.workspaceId}/teams/${w.ids.teamT}/statuses`, {
            name: 'zq-leak-status',
            category: 'todo',
          }),
        ok: 201,
        sees: ['owner', 'teamMember', 'projectMember'],
        namesRow: true,
      },
      {
        route: 'POST /api/projects/{projectId}/access-impact',
        send: (who, w) => who.post(`/api/projects/${w.ids.projectS}/access-impact`, { access: 'public' }),
        ok: 200,
        sees: ['owner', 'projectMember'],
        namesRow: true,
      },
      {
        route: 'GET /api/projects/{projectId}/members/{userId}/removal-impact',
        send: (who, w) => who.get(`/api/projects/${w.ids.projectS}/members/${w.people.projectMember}/removal-impact`),
        ok: 200,
        // The project is looked up first: someone who can't see it gets 404, someone who can gets 403.
        sees: ['owner', 'projectMember'],
        namesRow: true,
      },
    ];

    let pendingInvitationId = '';
    beforeAll(async () => {
      const pending = await createInvitation(database.db, {
        workspaceId: world.workspaceId,
        invitedById: world.people.owner,
        projectId: world.ids.projectS,
        teamId: world.ids.teamT,
      });
      pendingInvitationId = pending.id;
    });

    let githubSyncId = '';
    beforeAll(async () => {
      const [made] = await database.db
        .insert(githubApp)
        .values({
          workspaceId: world.workspaceId,
          appId: 1,
          slug: 'zq-app',
          name: 'zq-app-name',
          ownerLogin: 'zq-app-owner',
          htmlUrl: 'https://github.com/apps/zq-app',
          clientId: 'zq',
          clientSecretEncrypted: Buffer.from('unreadable'),
          privateKeyEncrypted: Buffer.from('unreadable'),
          webhookSecretEncrypted: Buffer.from('unreadable'),
          createdBy: world.people.owner,
        })
        .returning();
      const [sync] = await database.db
        .insert(githubSync)
        .values({
          workspaceId: world.workspaceId,
          appId: made?.id ?? '',
          installationId: 1,
          repositoryId: 2,
          repository: 'acme/zq-synced-repository',
          repositoryPrivate: true,
          publicAllowed: false,
          projectId: world.ids.projectS,
          direction: 'import',
          changeSeq: 0,
        })
        .returning();
      githubSyncId = sync?.id ?? '';
    });

    // The webhooks the routes above change: one each, made by the owner, so that the owner's own request goes last.
    const webhookUrl = 'https://hooks.example.test/zq-leak-webhook';
    const webhooks = { update: '', remove: '', rotate: '', deliveries: '', ping: '', redeliver: '', takeOver: '' };
    let deliveryOfRedeliver = '';
    beforeAll(async () => {
      for (const name of Object.keys(webhooks) as (keyof typeof webhooks)[]) {
        const made = await client('owner').post('/api/webhooks', { url: webhookUrl, events: ['issue.created'] });
        webhooks[name] = made.body.webhook.id;
        webhookSecrets.push(made.body.secret);
      }
      // One entry of the log, as the delivery job writes it, for the redelivery to name.
      const [entry] = await database.db
        .insert(webhookDelivery)
        .values({
          webhookId: webhooks.redeliver,
          eventId: uuid7(),
          eventType: 'issue.created',
          attempt: 1,
          statusCode: 200,
          durationMs: 5,
          attemptedAt: new Date(),
          deliveredAt: new Date(),
        })
        .returning();
      deliveryOfRedeliver = entry?.id ?? '';
    });

    describe.each(cases)('$route', ({ send, ok, sees, namesRow, before }) => {
      it('is refused to a member who is not an owner: 403 when they may see what it names, else 404, never a count or a name', async () => {
        for (const viewer of MEMBERS) {
          const response = await send(client(viewer), world);
          const expected = sees.includes(viewer) ? 403 : 404;
          expect(response.status, `${label(viewer)}: ${JSON.stringify(response.body)}`).toBe(expected);
          expect(apiErrorSchema.parse(response.body).code).toBe(expected === 403 ? 'forbidden' : 'not_found');
          for (const row of world.rows.filter((candidate) => candidate.workspace === 'W')) {
            for (const needle of row.needles) expectAbsent(response.text, needle, `${label(viewer)}, ${row.name}`);
          }
        }
      });

      it('answers 404 to a former member, to another workspace’s owner and to someone in no workspace, and 401 to nobody', async () => {
        for (const viewer of OUTSIDE_THE_WORKSPACE) {
          // Another workspace's owner acts in their own: it is only refused for what it names of this one.
          if (viewer === 'outsider' && !namesRow) continue;
          const response = await send(client(viewer), world);
          expect(response.status, `${label(viewer)}: ${JSON.stringify(response.body)}`).toBe(404);
          expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
        }
        expect((await send(client(null), world)).status).toBe(401);
      });

      it('lets the owner through', async () => {
        await before?.();
        const response = await send(client('owner'), world);
        expect(response.status, JSON.stringify(response.body)).toBe(ok);
      });
    });
  });

  describe('webhooks: what a list and a refusal show', () => {
    it('shows another workspace’s owner none of W’s webhooks, and nobody but the owner a secret, a url or a webhook id', async () => {
      const mine = await client('owner').get('/api/webhooks');
      expect(mine.status).toBe(200);
      const ids = (await database.db.select().from(webhook).where(eq(webhook.workspaceId, world.workspaceId))).map(
        (row) => row.id,
      );
      expect(ids.length).toBeGreaterThan(0);
      for (const viewer of viewers) {
        if (viewer === 'owner') continue;
        const responses = [
          await client(viewer).get('/api/webhooks'),
          await client(viewer).post('/api/webhooks', { url: 'https://zq-hook.example.test/', events: ['issue.moved'] }),
        ];
        for (const response of responses) {
          // Only the owner of another workspace gets in, and only into their own workspace.
          if (viewer === 'outsider') expect([200, 201]).toContain(response.status);
          else expect([403, 404], `${label(viewer)}`).toContain(response.status);
          for (const id of ids) expectAbsent(response.text, id, `${label(viewer)}, a webhook of W`);
          for (const secret of webhookSecrets) expectAbsent(response.text, secret, `${label(viewer)}, a secret of W`);
          expectAbsent(response.text, 'zq-leak-webhook', `${label(viewer)}, the url of a webhook of W`);
          // Refused, so nothing of a secret at all; the other workspace's owner is given their own new one.
          if (viewer !== 'outsider') expectAbsent(response.text, 'whsec_', `${label(viewer)}, a secret`);
        }
      }
    });

    it('lists the owner’s webhooks without a secret, and without the ciphertext', async () => {
      const response = await client('owner').get('/api/webhooks');
      expect(response.status).toBe(200);
      expectAbsent(response.text, 'whsec_', 'the owner’s list');
      for (const secret of webhookSecrets) expectAbsent(response.text, secret, 'the owner’s list');
      expectAbsent(response.text, 'secret', 'the owner’s list');
    });
  });

  describe('webhooks: the delivery log', () => {
    it('shows the owner the entries without a secret, a signature, a body or a message of the network, and nobody else any', async () => {
      // A webhook of W with entries: the one the redelivery case above seeded and queued on.
      const [seeded] = await database.db
        .select({ webhookId: webhookDelivery.webhookId })
        .from(webhookDelivery)
        .innerJoin(webhook, eq(webhook.id, webhookDelivery.webhookId))
        .where(eq(webhook.workspaceId, world.workspaceId))
        .limit(1);
      const logOf = `/api/webhooks/${seeded?.webhookId}/deliveries`;
      const listed = await client('owner').get(logOf);
      expect(listed.status).toBe(200);
      expect(listed.body.deliveries.length).toBeGreaterThan(0);
      for (const secret of webhookSecrets) expectAbsent(listed.text, secret, 'the owner’s delivery log');
      expectAbsent(listed.text, 'whsec_', 'the owner’s delivery log');
      expectAbsent(listed.text, 'signature', 'the owner’s delivery log');
      for (const viewer of viewers) {
        if (viewer === 'owner') continue;
        const response = await client(viewer).get(logOf);
        expect([403, 404], label(viewer)).toContain(response.status);
        expectAbsent(response.text, 'issue.created', `${label(viewer)}, the delivery log of W`);
      }
    });
  });

  describe('POST /api/sync/push: owner mutations', () => {
    // The denied cases first, all of them: nothing they do may change a thing. The owner's go last, on rows made for them.
    describe.each(ownerCases)('$name', (ownerCase) => {
      it('is refused to a member who is not an owner (forbidden for what they see, else not_found) and writes nothing', async () => {
        const before = [await lastSeq(), await workspaceName()];
        for (const viewer of MEMBERS) {
          const [result] = await push(app, world.people[viewer], world.workspaceId, [
            { name: ownerCase.name, args: ownerCase.denied(world, viewer) },
          ]);
          const expected = ownerCase.sees(world).includes(viewer) ? 'forbidden' : 'not_found';
          expect(result, `${label(viewer)}: ${JSON.stringify(result)}`).toMatchObject({
            status: 'rejected',
            code: expected,
          });
        }
        expect([await lastSeq(), await workspaceName()]).toEqual(before);
      });

      it('is refused as a whole (404) to a former member, to another workspace’s owner and to someone in no workspace', async () => {
        const before = await lastSeq();
        for (const viewer of OUTSIDE_THE_WORKSPACE) {
          const response = await client(viewer).post('/api/sync/push', {
            protocol_version: 1,
            workspace_id: world.workspaceId,
            client_id: uuid7(),
            mutations: [{ mutation_id: uuid7(), name: ownerCase.name, args: ownerCase.denied(world, viewer) }],
          });
          expect(response.status, label(viewer)).toBe(404);
          expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
        }
        expect(await lastSeq()).toEqual(before);
      });

      it('does not apply what another workspace’s owner names of this one, in their own workspace: not_found', async () => {
        if (!ownerCase.namesRow) return;
        const before = await lastSeq();
        const [result] = await push(app, world.people.outsider, world.otherWorkspaceId, [
          { name: ownerCase.name, args: ownerCase.denied(world, 'teamMember') },
        ]);
        expect(result, JSON.stringify(result)).toMatchObject({ status: 'rejected', code: 'not_found' });
        expect(await lastSeq()).toEqual(before);
      });
    });

    it('applies every one of them for the owner', async () => {
      for (const ownerCase of ownerCases) {
        const args = await ownerCase.allowed(world);
        const [result] = await push(app, world.people.owner, world.workspaceId, [{ name: ownerCase.name, args }]);
        expect(result, `${ownerCase.name}: ${JSON.stringify(result)}`).toMatchObject({ status: 'applied' });
      }
    });
  });

  describe('POST /api/sync/push: writes under a hidden project', () => {
    // Anything that names the private project's issue, comment or saved view is `not_found` to someone who can't see
    // it: the same answer as for an id that does not exist, so a write confirms nothing. (The pull's `inconsistent` and
    // purge paths are in `pull-paths.spec.ts`.)
    const template = (w: World) => ({
      name: 'zq-planted template',
      title: '',
      description: '',
      status: null,
      priority: null,
      assignee_id: null,
      label_ids: [],
      project_id: w.ids.projectS,
      due_in_days: null,
      estimate: null,
      sub_issues: [],
      repeat: null,
    });
    const writes: readonly { name: string; args: (w: World, viewer: Viewer) => Record<string, unknown> }[] = [
      { name: 'issue.create', args: (w) => ({ id: uuid7(), project_id: w.ids.projectS, title: 'zq-planted issue' }) },
      { name: 'issue.set_title', args: (w) => ({ issue_id: w.ids.issueS, title: 'zq-planted title' }) },
      {
        name: 'issue.set_description',
        args: (w) => ({ issue_id: w.ids.issueS, description: 'zq-planted', base_version: 0 }),
      },
      { name: 'issue.set_status', args: (w) => ({ issue_id: w.ids.issueS, status: 'done' }) },
      { name: 'issue.set_priority', args: (w) => ({ issue_id: w.ids.issueS, priority: 'urgent' }) },
      { name: 'issue.set_assignee', args: (w, viewer) => ({ issue_id: w.ids.issueS, assignee_id: w.people[viewer] }) },
      { name: 'issue.set_due_date', args: (w) => ({ issue_id: w.ids.issueS, due_date: '2030-01-01' }) },
      { name: 'issue.set_parent', args: (w) => ({ issue_id: w.ids.issueS, parent_id: null }) },
      { name: 'issue.set_estimate', args: (w) => ({ issue_id: w.ids.issueS, estimate: 3 }) },
      { name: 'issue.set_cycle', args: (w) => ({ issue_id: w.ids.issueS, cycle_id: w.ids.cycleT }) },
      { name: 'issue.set_milestone', args: (w) => ({ issue_id: w.ids.issueS, milestone_id: w.ids.milestoneS }) },
      { name: 'issue.snooze', args: (w) => ({ issue_id: w.ids.issueS, until: '2099-01-01T09:00:00.000Z' }) },
      { name: 'issue.mark_duplicate', args: (w) => ({ issue_id: w.ids.issueS, duplicate_of_id: w.ids.issueP }) },
      { name: 'issue.mark_duplicate', args: (w) => ({ issue_id: w.ids.issueP, duplicate_of_id: w.ids.issueS }) },
      { name: 'project.set_overview', args: (w) => ({ project_id: w.ids.projectS, description: 'zq-planted' }) },
      {
        name: 'milestone.create',
        args: (w) => ({ id: uuid7(), project_id: w.ids.projectS, name: 'zq-planted milestone' }),
      },
      { name: 'milestone.update', args: (w) => ({ milestone_id: w.ids.milestoneS, name: 'zq-planted milestone' }) },
      { name: 'milestone.delete', args: (w) => ({ milestone_id: w.ids.milestoneS }) },
      {
        name: 'project_update.create',
        args: (w) => ({ id: uuid7(), project_id: w.ids.projectS, health: 'off_track', body: 'zq-planted update' }),
      },
      { name: 'project_update.edit', args: (w) => ({ project_update_id: w.ids.updateS, body: 'zq-planted edit' }) },
      { name: 'project_update.delete', args: (w) => ({ project_update_id: w.ids.updateS }) },
      { name: 'document.create', args: (w) => ({ id: uuid7(), project_id: w.ids.projectS, title: 'zq-planted' }) },
      {
        name: 'document.create',
        args: (w) => ({ id: uuid7(), parent_id: w.ids.documentS, project_id: w.ids.projectS, title: 'zq-planted' }),
      },
      {
        name: 'document.set_title',
        args: (w) => ({
          document_id: w.ids.documentS,
          title: 'zq-planted',
          base_title: 'Document zq-document-in-secret',
        }),
      },
      {
        name: 'document.set_content',
        args: (w) => ({ document_id: w.ids.documentS, content: 'zq-planted', base_version: 0 }),
      },
      {
        name: 'document.move',
        args: (w) => ({ document_id: w.ids.documentS, team_id: null, project_id: null, parent_id: null }),
      },
      { name: 'document.delete', args: (w) => ({ document_id: w.ids.documentS }) },
      { name: 'document.restore', args: (w) => ({ document_id: w.ids.documentS }) },
      { name: 'document.subscribe', args: (w) => ({ document_id: w.ids.documentS }) },
      { name: 'document.unsubscribe', args: (w) => ({ document_id: w.ids.documentS }) },
      {
        name: 'document_comment.create',
        args: (w) => ({ id: uuid7(), document_id: w.ids.documentS, body: 'zq-planted' }),
      },
      {
        name: 'document_comment.edit',
        args: (w) => ({ document_comment_id: w.ids.documentCommentS, body: 'zq-planted' }),
      },
      { name: 'document_comment.delete', args: (w) => ({ document_comment_id: w.ids.documentCommentS }) },
      {
        name: 'document_comment.set_resolved',
        args: (w) => ({ document_comment_id: w.ids.documentCommentS, resolved: true }),
      },
      {
        name: 'document_comment.react',
        args: (w) => ({ document_comment_id: w.ids.documentCommentS, emoji: '👍', reacted: true }),
      },
      {
        name: 'initiative.add_project',
        args: (w) => ({ initiative_id: w.ids.initiativeId, project_id: w.ids.projectS }),
      },
      {
        name: 'initiative.remove_project',
        args: (w) => ({ initiative_id: w.ids.initiativeId, project_id: w.ids.projectS }),
      },
      {
        name: 'project_update_comment.create',
        args: (w) => ({ id: uuid7(), project_update_id: w.ids.updateS, body: 'zq-planted comment' }),
      },
      {
        name: 'project_update_comment.edit',
        args: (w) => ({ comment_id: w.ids.updateCommentS, body: 'zq-planted edit' }),
      },
      { name: 'project_update_comment.delete', args: (w) => ({ comment_id: w.ids.updateCommentS }) },
      {
        name: 'project_update_reaction.add',
        args: (w) => ({ id: uuid7(), project_update_id: w.ids.updateS, emoji: '👍' }),
      },
      {
        name: 'project_update_reaction.remove',
        args: (w) => ({ project_update_id: w.ids.updateS, comment_id: w.ids.updateCommentS, emoji: '👍' }),
      },
      {
        name: 'issue_template.create',
        args: (w) => ({ ...template(w), id: uuid7(), team_id: w.ids.teamT }),
      },
      { name: 'issue_template.update', args: (w) => ({ ...template(w), template_id: w.ids.templateS }) },
      { name: 'issue_template.delete', args: (w) => ({ template_id: w.ids.templateS }) },
      { name: 'issue.move', args: (w) => ({ issue_id: w.ids.issueS, project_id: w.ids.projectP }) },
      { name: 'issue.delete', args: (w) => ({ issue_id: w.ids.issueS }) },
      { name: 'issue.restore', args: (w) => ({ issue_id: w.ids.issueS }) },
      { name: 'issue.archive', args: (w) => ({ issue_id: w.ids.issueS }) },
      { name: 'issue.unarchive', args: (w) => ({ issue_id: w.ids.issueS }) },
      ...(built('assignment.mark_seen')
        ? [{ name: 'assignment.mark_seen', args: (w: World) => ({ issue_id: w.ids.issueS }) }]
        : []),
      { name: 'issue.add_label', args: (w) => ({ issue_id: w.ids.issueS, label_id: w.ids.labelId }) },
      { name: 'issue.remove_label', args: (w) => ({ issue_id: w.ids.issueS, label_id: w.ids.labelId }) },
      { name: 'comment.create', args: (w) => ({ id: uuid7(), issue_id: w.ids.issueS, body: 'zq-planted comment' }) },
      { name: 'comment.edit', args: (w) => ({ comment_id: w.ids.commentS, body: 'zq-planted edit' }) },
      { name: 'comment.delete', args: (w) => ({ comment_id: w.ids.commentS }) },
      { name: 'comment.set_resolved', args: (w) => ({ comment_id: w.ids.commentS, resolved: true }) },
      {
        name: 'reaction.add',
        args: (w) => ({ id: uuid7(), issue_id: w.ids.issueS, comment_id: w.ids.commentS, emoji: '👍' }),
      },
      { name: 'reaction.remove', args: (w) => ({ issue_id: w.ids.issueS, emoji: '👍' }) },
      { name: 'issue.subscribe', args: (w) => ({ issue_id: w.ids.issueS }) },
      { name: 'issue.unsubscribe', args: (w) => ({ issue_id: w.ids.issueS }) },
      {
        name: 'issue.set_reminder',
        args: (w) => ({ issue_id: w.ids.issueS, remind_at: '2099-01-01T09:00:00.000Z' }),
      },
      { name: 'issue.set_reminder', args: (w) => ({ issue_id: w.ids.issueS, remind_at: null }) },
      {
        name: 'notification.snooze',
        args: (w) => ({
          notification_id: notificationNamed(w, 'projectMember', 'secret'),
          until: '2099-01-01T09:00:00.000Z',
        }),
      },
      // Someone else's notification (the project member's, about the private issue): not_found, as for one that is not there.
      {
        name: 'notification.mark_read',
        args: (w) => ({ notification_id: notificationNamed(w, 'projectMember', 'secret') }),
      },
      {
        name: 'notification.mark_unread',
        args: (w) => ({ notification_id: notificationNamed(w, 'projectMember', 'secret') }),
      },
      {
        name: 'saved_view.create',
        args: (w) => ({
          id: uuid7(),
          name: 'zq-planted view',
          scope: 'project',
          project_id: w.ids.projectS,
          filters: {},
          layout: 'list',
        }),
      },
    ];

    it.each(writes)(
      '$name names the private project: not_found to everyone who may not see it, and nothing is written',
      async ({ name, args }) => {
        const before = await lastSeq();
        for (const viewer of ['teamMember', 'nonMember', 'otherTeamMember'] as const) {
          const [result] = await push(app, world.people[viewer], world.workspaceId, [
            { name, args: args(world, viewer) },
          ]);
          expect(result, `${label(viewer)}: ${JSON.stringify(result)}`).toMatchObject({
            status: 'rejected',
            code: 'not_found',
          });
        }
        // Another workspace's owner, acting in their own workspace, with this one's ids.
        const [foreign] = await push(app, world.people.outsider, world.otherWorkspaceId, [
          { name, args: args(world, 'outsider') },
        ]);
        expect(foreign, JSON.stringify(foreign)).toMatchObject({ status: 'rejected', code: 'not_found' });
        expect(await lastSeq()).toEqual(before);
      },
    );

    it('is refused as a whole (404) to a former member and someone in no workspace, with every one of them', async () => {
      const before = await lastSeq();
      for (const viewer of ['former', 'stranger'] as const) {
        const response = await client(viewer).post('/api/sync/push', {
          protocol_version: 1,
          workspace_id: world.workspaceId,
          client_id: uuid7(),
          mutations: writes.map(({ name, args }) => ({ mutation_id: uuid7(), name, args: args(world, viewer) })),
        });
        expect(response.status, label(viewer)).toBe(404);
      }
      expect(await lastSeq()).toEqual(before);
    });

    it.runIf(built('assignment.mark_seen'))(
      'assignment.mark_seen: someone else’s marker is a no-op that writes nothing, for someone who sees the issue too',
      async () => {
        const [assigned] = world.rows.filter((row) => row.entity === 'issue' && row.name === 'issue assigned-secret');
        const before = await lastSeq();
        for (const viewer of ['owner'] as const) {
          const [result] = await push(app, world.people[viewer], world.workspaceId, [
            { name: 'assignment.mark_seen', args: { issue_id: assigned?.id } },
          ]);
          expect(result, label(viewer)).toMatchObject({ status: 'applied' });
        }
        expect(await lastSeq()).toEqual(before);
        const markers = await database.db.select().from(assignmentMarker);
        expect(
          markers
            .filter((marker) => marker.issueId === assigned?.id)
            .every((marker) => marker.assignmentSeenAt === null),
        ).toBe(true);
      },
    );

    it.runIf(built('assignment.mark_all_seen'))(
      'assignment.mark_all_seen: names no row, and writes nothing for someone with no marker of their own',
      async () => {
        const before = await lastSeq();
        for (const viewer of ['owner', 'nonMember', 'otherTeamMember'] as const) {
          const [result] = await push(app, world.people[viewer], world.workspaceId, [
            { name: 'assignment.mark_all_seen', args: {} },
          ]);
          expect(result, label(viewer)).toMatchObject({ status: 'applied' });
        }
        expect(await lastSeq()).toEqual(before);
      },
    );

    it('notification.mark_read and mark_unread: someone else’s notification is not_found, to the owner of the workspace too', async () => {
      const before = await lastSeq();
      for (const viewer of ['owner', 'teamMember', 'nonMember'] as const) {
        for (const name of ['notification.mark_read', 'notification.mark_unread'] as const) {
          const [result] = await push(app, world.people[viewer], world.workspaceId, [
            { name, args: { notification_id: notificationNamed(world, 'projectMember', 'secret') } },
          ]);
          expect(result, `${label(viewer)} ${name}`).toMatchObject({ status: 'rejected', code: 'not_found' });
        }
      }
      expect(await lastSeq()).toEqual(before);
    });

    it('notification.delete and delete_all: leave another person’s notifications alone', async () => {
      const before = await lastSeq();
      const theirs = notificationNamed(world, 'projectMember', 'secret');
      for (const viewer of ['owner', 'nonMember', 'otherTeamMember'] as const) {
        const results = await push(app, world.people[viewer], world.workspaceId, [
          // A no-op, as for one that is not there: the answer says nothing about the id.
          { name: 'notification.delete', args: { notification_id: theirs } },
          { name: 'notification.delete_all', args: { read_only: false, before: '2099-01-01T00:00:00.000Z' } },
        ]);
        expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      }
      // The outsider's own, about the initiative, is all that goes (#810).
      const written = await database.db
        .select({ entity: change.entity, op: change.op, userId: change.userId })
        .from(change)
        .where(and(eq(change.workspaceId, world.workspaceId), gt(change.seq, before ?? 0)));
      expect(written).toEqual([{ entity: 'page_notification', op: 'delete', userId: world.people.nonMember }]);
      expect(await database.db.select().from(notification).where(eq(notification.id, theirs))).toHaveLength(1);
    });

    it('notification.mark_read and mark_all_read: a notification about an issue the person can’t see is not_found, and is left alone (P8)', async () => {
      const hidden = notificationNamed(world, 'teamMember', 'hidden-secret');
      const before = await lastSeq();
      const [read, all] = await push(app, world.people.teamMember, world.workspaceId, [
        { name: 'notification.mark_read', args: { notification_id: hidden } },
        { name: 'notification.mark_all_read', args: {} },
      ]);
      expect(read, JSON.stringify(read)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(all, JSON.stringify(all)).toMatchObject({ status: 'applied' });
      // Their own notifications about the open issue and the open project's document were marked; the hidden ones were
      // not, and no change names them.
      expect(await lastSeq()).toEqual((before ?? 0) + 2);
      const pages = await database.db
        .select()
        .from(pageNotification)
        .where(eq(pageNotification.userId, world.people.teamMember));
      expect(pages.map((row) => [row.data, row.readAt === null])).toEqual(
        expect.arrayContaining([
          [{ note: 'zq-page-notification-teamMember-in-secret' }, true],
          [{ note: 'zq-page-notification-teamMember-in-open' }, false],
        ]),
      );
      const rows = await database.db
        .select()
        .from(notification)
        .where(eq(notification.userId, world.people.teamMember));
      expect(rows.map((row) => [row.data, row.readAt === null])).toEqual(
        expect.arrayContaining([
          [{ note: 'zq-notification-hidden-secret' }, true],
          [{ note: 'zq-notification-hidden-bee' }, true],
          [{ note: 'zq-notification-open' }, false],
        ]),
      );
    });

    it('notification.mark_all_read and issue.subscribe: write nothing for another person’s rows', async () => {
      const before = await lastSeq();
      for (const viewer of ['owner', 'nonMember', 'otherTeamMember'] as const) {
        const [result] = await push(app, world.people[viewer], world.workspaceId, [
          { name: 'notification.mark_all_read', args: {} },
        ]);
        expect(result, label(viewer)).toMatchObject({ status: 'applied' });
      }
      expect(await lastSeq()).toEqual(before);
      const [secretNote] = await database.db
        .select()
        .from(notification)
        .where(eq(notification.id, notificationNamed(world, 'projectMember', 'secret')));
      expect(secretNote?.readAt).toBeNull();
    });

    it('saved_view.update and saved_view.delete: someone else’s view is not_found, to the owner of the workspace too', async () => {
      const [view] = world.rows.filter((row) => row.entity === 'saved_view' && row.to.includes('projectMember'));
      const before = await lastSeq();
      for (const viewer of ['owner', 'teamMember', 'nonMember'] as const) {
        for (const [name, args] of [
          ['saved_view.update', { saved_view_id: view?.id, name: 'zq-planted rename' }],
          ['saved_view.delete', { saved_view_id: view?.id }],
          ['saved_view.set_display', { saved_view_id: view?.id, display: null }],
        ] as const) {
          const [result] = await push(app, world.people[viewer], world.workspaceId, [{ name, args }]);
          expect(result, `${label(viewer)} ${name}`).toMatchObject({ status: 'rejected', code: 'not_found' });
        }
      }
      expect(await lastSeq()).toEqual(before);
      expect(viewers.length).toBeGreaterThan(0);
    });
  });

  it('saved_view.update, .delete, .set_sharing and .set_display on a view shared with T: forbidden to those who receive it, not_found to the rest, nothing written', async () => {
    // Shared with T, so the people of T and the owners name it (P5); only its creator changes it (#444).
    const [view] = world.rows.filter(
      (row) => row.entity === 'saved_view' && row.name === 'saved view of T shared with T',
    );
    const before = await lastSeq();
    const calls = [
      ['saved_view.update', { saved_view_id: view?.id, name: 'zq-planted rename' }],
      ['saved_view.delete', { saved_view_id: view?.id }],
      ['saved_view.set_sharing', { saved_view_id: view?.id, team_id: null }],
      ['saved_view.set_display', { saved_view_id: view?.id, display: null }],
    ] as const;
    for (const viewer of ['owner', 'projectMember', 'nonMember', 'otherTeamMember'] as const) {
      for (const [name, args] of calls) {
        const [result] = await push(app, world.people[viewer], world.workspaceId, [{ name, args }]);
        const named = view?.to.includes(viewer);
        expect(result, `${label(viewer)} ${name}`).toMatchObject({
          status: 'rejected',
          code: named ? 'forbidden' : 'not_found',
        });
      }
    }
    expect(await lastSeq()).toEqual(before);
  });

  describe('the owner and nobody else', () => {
    it('is not vacuous: someone who is not the owner is refused the same thing the owner gets, and the owner did apply it', async () => {
      expect(ownerCases.length).toBeGreaterThan(10);
      const name = await workspaceName();
      expect(name).toBe('Leak suite workspace, renamed');
    });
  });
});
