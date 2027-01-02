import type { INestApplication } from '@nestjs/common';
import type { ApiTokenScope } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { rateLimitCounter, workspaceCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createWorkspaceMember } from '../test/factories.js';
import {
  as,
  createWorld,
  expectAbsent,
  notificationNamed,
  startApp,
  type Viewer,
  viewerKinds,
  viewers,
  type World,
} from './world.js';

// The resource API (#713: everything around issues) and the file, history and trash routes opened with it, with API
// tokens, as the people of the leak world. Each route below names one thing that `teamMember` must not reach: what is
// in the private project S, the other team's, or somebody's own. For them, and for everyone outside the workspace,
// the answer is that of a row that does not exist. A read token writes nothing. A token reaches one workspace (#716):
// one made for another finds none of these, though its person can. The titles name the routes, and `coverage.spec.ts`
// checks that.

const OUTSIDE = ['former', 'outsider', 'stranger'] as const;
const CURRENT: readonly Viewer[] = ['owner', 'teamMember', 'projectMember', 'nonMember', 'otherTeamMember'];
const MISSING = '0193f500-0000-7000-8000-00000000dead';
/** Between them they may reach everything the routes below name: the private project S, and the other team's rows. */
const IN_BOTH = ['projectMember', 'otherTeamMember'] as const;

/** The ids the routes below are asked for. */
interface Targets {
  issue: string;
  comment: string;
  project: string;
  milestone: string;
  update: string;
  updateComment: string;
  document: string;
  documentComment: string;
  template: string;
  view: string;
  dashboard: string;
  team: string;
  status: string;
  cycle: string;
  label: string;
  initiative: string;
  initiativeUpdate: string;
  notification: string;
  /** A current member who is in neither the other team nor the private project. */
  person: string;
  file: string;
  documentFile: string;
  workspace: string;
}

interface Case {
  readonly route: string;
  /** The path with the ids in it, when it is not the route with its parameters filled from `targets`. */
  readonly path: (targets: Targets) => string;
  readonly body?: (targets: Targets) => object;
  /** Whether `teamMember` may not reach what it names. Otherwise only the people outside the workspace may not. */
  readonly hidden: boolean;
}

const issuePath = (suffix: string) => (t: Targets) => `/api/issues/${t.issue}${suffix}`;
const at = (path: (t: Targets) => string, body?: object | ((t: Targets) => object)) => ({
  path,
  ...(body && { body: typeof body === 'function' ? (body as (t: Targets) => object) : () => body }),
});
const secret = (route: string, rest: ReturnType<typeof at>): Case => ({ route, hidden: true, ...rest });
const shared = (route: string, rest: ReturnType<typeof at>): Case => ({ route, hidden: false, ...rest });

const text = { body: 'Changed' };
const inWorkspace = (suffix: string) => (t: Targets) => `/api/workspaces/${t.workspace}${suffix}`;

const CASES: readonly Case[] = [
  // Issues.
  secret('DELETE /api/issues/{idOrKey}', at(issuePath(''))),
  secret('POST /api/issues/{idOrKey}/restore', at(issuePath('/restore'))),
  secret('PUT /api/issues/{idOrKey}/archive', at(issuePath('/archive'))),
  secret('DELETE /api/issues/{idOrKey}/archive', at(issuePath('/archive'))),
  secret('POST /api/issues/{idOrKey}/duplicate', at(issuePath('/duplicate'), {})),
  secret(
    'PUT /api/issues/{idOrKey}/duplicate-of',
    at(issuePath('/duplicate-of'), (t) => ({ issue: t.issue })),
  ),
  secret(
    'PATCH /api/issues/{idOrKey}/comments/{commentId}',
    at((t) => `/api/issues/${t.issue}/comments/${t.comment}`, text),
  ),
  secret(
    'DELETE /api/issues/{idOrKey}/comments/{commentId}',
    at((t) => `/api/issues/${t.issue}/comments/${t.comment}`),
  ),
  secret('PUT /api/issues/{idOrKey}/reminder', at(issuePath('/reminder'), { remind_at: '2030-01-01T00:00:00.000Z' })),
  secret('DELETE /api/issues/{idOrKey}/reminder', at(issuePath('/reminder'))),
  secret('PUT /api/issues/{idOrKey}/subscription', at(issuePath('/subscription'))),
  secret('DELETE /api/issues/{idOrKey}/subscription', at(issuePath('/subscription'))),
  secret('GET /api/issues/{idOrKey}/attachments', at(issuePath('/attachments'))),
  secret('GET /api/issues/{idOrKey}/git-links', at(issuePath('/git-links'))),
  // Files.
  secret(
    'POST /api/issues/{issueId}/attachments',
    at((t) => `/api/issues/${t.issue}/attachments`, {}),
  ),
  secret(
    'POST /api/documents/{documentId}/attachments',
    at((t) => `/api/documents/${t.document}/attachments`, {}),
  ),
  shared('POST /api/workspaces/{workspaceId}/attachments', at(inWorkspace('/attachments'), {})),
  secret(
    'GET /api/attachments/{attachmentId}',
    at((t) => `/api/attachments/${t.file}`),
  ),
  secret(
    'DELETE /api/attachments/{attachmentId}',
    at((t) => `/api/attachments/${t.file}`),
  ),
  secret(
    'GET /api/documents/{documentId}/attachments',
    at((t) => `/api/documents/${t.document}/attachments`),
  ),
  // Projects, milestones and project updates.
  secret(
    'GET /api/projects/{projectId}',
    at((t) => `/api/projects/${t.project}`),
  ),
  secret(
    'PATCH /api/projects/{projectId}',
    at((t) => `/api/projects/${t.project}`, { description: 'x' }),
  ),
  secret(
    'GET /api/projects/{projectId}/milestones',
    at((t) => `/api/projects/${t.project}/milestones`),
  ),
  secret(
    'POST /api/projects/{projectId}/milestones',
    at((t) => `/api/projects/${t.project}/milestones`, { name: 'x' }),
  ),
  secret(
    'PATCH /api/milestones/{milestoneId}',
    at((t) => `/api/milestones/${t.milestone}`, { name: 'x' }),
  ),
  secret(
    'DELETE /api/milestones/{milestoneId}',
    at((t) => `/api/milestones/${t.milestone}`),
  ),
  secret(
    'GET /api/projects/{projectId}/updates',
    at((t) => `/api/projects/${t.project}/updates`),
  ),
  secret(
    'POST /api/projects/{projectId}/updates',
    at((t) => `/api/projects/${t.project}/updates`, { health: 'on_track', body: 'x' }),
  ),
  secret(
    'PATCH /api/project-updates/{updateId}',
    at((t) => `/api/project-updates/${t.update}`, { health: 'at_risk', body: 'x' }),
  ),
  secret(
    'DELETE /api/project-updates/{updateId}',
    at((t) => `/api/project-updates/${t.update}`),
  ),
  secret(
    'GET /api/project-updates/{updateId}/comments',
    at((t) => `/api/project-updates/${t.update}/comments`),
  ),
  secret(
    'POST /api/project-updates/{updateId}/comments',
    at((t) => `/api/project-updates/${t.update}/comments`, text),
  ),
  secret(
    'PATCH /api/project-update-comments/{commentId}',
    at((t) => `/api/project-update-comments/${t.updateComment}`, text),
  ),
  secret(
    'DELETE /api/project-update-comments/{commentId}',
    at((t) => `/api/project-update-comments/${t.updateComment}`),
  ),
  secret(
    'GET /api/project-updates/{updateId}/reactions',
    at((t) => `/api/project-updates/${t.update}/reactions`),
  ),
  secret(
    'PUT /api/project-updates/{updateId}/reactions/{emoji}',
    at((t) => `/api/project-updates/${t.update}/reactions/%F0%9F%91%8D`),
  ),
  secret(
    'DELETE /api/project-updates/{updateId}/reactions/{emoji}',
    at((t) => `/api/project-updates/${t.update}/reactions/%F0%9F%91%8D`),
  ),
  // Initiatives: everyone's in the workspace, their links are their projects'.
  shared('GET /api/workspaces/{workspaceId}/initiatives', at(inWorkspace('/initiatives'))),
  shared('POST /api/workspaces/{workspaceId}/initiatives', at(inWorkspace('/initiatives'), { name: 'x' })),
  shared(
    'GET /api/initiatives/{initiativeId}',
    at((t) => `/api/initiatives/${t.initiative}`),
  ),
  shared(
    'PATCH /api/initiatives/{initiativeId}',
    at((t) => `/api/initiatives/${t.initiative}`, { name: 'x' }),
  ),
  shared(
    'DELETE /api/initiatives/{initiativeId}',
    at((t) => `/api/initiatives/${t.initiative}`),
  ),
  secret(
    'PUT /api/initiatives/{initiativeId}/projects/{projectId}',
    at((t) => `/api/initiatives/${t.initiative}/projects/${t.project}`),
  ),
  secret(
    'DELETE /api/initiatives/{initiativeId}/projects/{projectId}',
    at((t) => `/api/initiatives/${t.initiative}/projects/${t.project}`),
  ),
  shared(
    'GET /api/initiatives/{initiativeId}/updates',
    at((t) => `/api/initiatives/${t.initiative}/updates`),
  ),
  shared(
    'POST /api/initiatives/{initiativeId}/updates',
    at((t) => `/api/initiatives/${t.initiative}/updates`, { health: 'on_track', body: 'x' }),
  ),
  shared(
    'PATCH /api/initiative-updates/{updateId}',
    at((t) => `/api/initiative-updates/${t.initiativeUpdate}`, { health: 'at_risk', body: 'x' }),
  ),
  shared(
    'DELETE /api/initiative-updates/{updateId}',
    at((t) => `/api/initiative-updates/${t.initiativeUpdate}`),
  ),
  // Documents.
  shared('GET /api/workspaces/{workspaceId}/documents', at(inWorkspace('/documents'))),
  shared('POST /api/workspaces/{workspaceId}/documents', at(inWorkspace('/documents'), { title: 'x' })),
  secret(
    'GET /api/documents/{documentId}',
    at((t) => `/api/documents/${t.document}`),
  ),
  secret(
    'PATCH /api/documents/{documentId}',
    at((t) => `/api/documents/${t.document}`, { title: 'x' }),
  ),
  secret(
    'DELETE /api/documents/{documentId}',
    at((t) => `/api/documents/${t.document}`),
  ),
  secret(
    'PUT /api/documents/{documentId}/location',
    at((t) => `/api/documents/${t.document}/location`, {}),
  ),
  secret(
    'POST /api/documents/{documentId}/restore',
    at((t) => `/api/documents/${t.document}/restore`),
  ),
  secret(
    'PUT /api/documents/{documentId}/reactions/{emoji}',
    at((t) => `/api/documents/${t.document}/reactions/%F0%9F%91%8D`),
  ),
  secret(
    'DELETE /api/documents/{documentId}/reactions/{emoji}',
    at((t) => `/api/documents/${t.document}/reactions/%F0%9F%91%8D`),
  ),
  secret(
    'GET /api/documents/{documentId}/comments',
    at((t) => `/api/documents/${t.document}/comments`),
  ),
  secret(
    'POST /api/documents/{documentId}/comments',
    at((t) => `/api/documents/${t.document}/comments`, text),
  ),
  secret(
    'PATCH /api/document-comments/{commentId}',
    at((t) => `/api/document-comments/${t.documentComment}`, text),
  ),
  secret(
    'DELETE /api/document-comments/{commentId}',
    at((t) => `/api/document-comments/${t.documentComment}`),
  ),
  secret(
    'PUT /api/document-comments/{commentId}/resolution',
    at((t) => `/api/document-comments/${t.documentComment}/resolution`),
  ),
  secret(
    'DELETE /api/document-comments/{commentId}/resolution',
    at((t) => `/api/document-comments/${t.documentComment}/resolution`),
  ),
  secret(
    'PUT /api/document-comments/{commentId}/reactions/{emoji}',
    at((t) => `/api/document-comments/${t.documentComment}/reactions/%F0%9F%91%8D`),
  ),
  secret(
    'DELETE /api/document-comments/{commentId}/reactions/{emoji}',
    at((t) => `/api/document-comments/${t.documentComment}/reactions/%F0%9F%91%8D`),
  ),
  secret(
    'GET /api/documents/{documentId}/versions',
    at((t) => `/api/documents/${t.document}/versions`),
  ),
  secret(
    'GET /api/documents/{documentId}/versions/{versionId}',
    at((t) => `/api/documents/${t.document}/versions/${MISSING}`),
  ),
  shared('GET /api/workspaces/{workspaceId}/documents/trash', at(inWorkspace('/documents/trash'))),
  // Teams, their settings, statuses and cycles, and labels.
  secret(
    'GET /api/workspaces/{workspaceId}/teams/{teamId}',
    at((t) => `/api/workspaces/${t.workspace}/teams/${t.team}`),
  ),
  secret(
    'PATCH /api/workspaces/{workspaceId}/teams/{teamId}/settings',
    at((t) => `/api/workspaces/${t.workspace}/teams/${t.team}/settings`, { triage_enabled: true }),
  ),
  secret(
    'PATCH /api/workspaces/{workspaceId}/teams/{teamId}/statuses/{statusId}',
    at((t) => `/api/workspaces/${t.workspace}/teams/${t.team}/statuses/${t.status}`, { name: 'x' }),
  ),
  secret(
    'DELETE /api/workspaces/{workspaceId}/teams/{teamId}/statuses/{statusId}',
    at((t) => `/api/workspaces/${t.workspace}/teams/${t.team}/statuses/${t.status}`),
  ),
  secret(
    'PUT /api/workspaces/{workspaceId}/teams/{teamId}/statuses/order',
    at(
      (t) => `/api/workspaces/${t.workspace}/teams/${t.team}/statuses/order`,
      (t) => ({ category: 'todo', ids: [t.status] }),
    ),
  ),
  secret(
    'GET /api/cycles/{cycleId}',
    at((t) => `/api/cycles/${t.cycle}`),
  ),
  secret(
    'GET /api/cycles/{cycleId}/progress',
    at((t) => `/api/cycles/${t.cycle}/progress`),
  ),
  secret(
    'PATCH /api/cycles/{cycleId}',
    at((t) => `/api/cycles/${t.cycle}`, { name: 'x' }),
  ),
  secret(
    'POST /api/cycles/{cycleId}/end',
    at((t) => `/api/cycles/${t.cycle}/end`),
  ),
  shared(
    'PATCH /api/labels/{labelId}',
    at((t) => `/api/labels/${t.label}`, { name: 'x' }),
  ),
  // Projects, teams and their members, moving an issue, and removing labels.
  secret(
    'POST /api/issues/{idOrKey}/move',
    at(issuePath('/move'), (t) => ({ project_id: t.project })),
  ),
  secret(
    'POST /api/workspaces/{workspaceId}/projects',
    at(inWorkspace('/projects'), (t) => ({ team_id: t.team, name: 'x', prefix: 'QQQ' })),
  ),
  secret(
    'PUT /api/projects/{projectId}/archive',
    at((t) => `/api/projects/${t.project}/archive`),
  ),
  secret(
    'DELETE /api/projects/{projectId}/archive',
    at((t) => `/api/projects/${t.project}/archive`),
  ),
  secret(
    'GET /api/projects/{projectId}/members',
    at((t) => `/api/projects/${t.project}/members`),
  ),
  secret(
    'PUT /api/projects/{projectId}/members/{userId}',
    at((t) => `/api/projects/${t.project}/members/${t.person}`),
  ),
  secret(
    'DELETE /api/projects/{projectId}/members/{userId}',
    at((t) => `/api/projects/${t.project}/members/${t.person}`),
  ),
  shared('POST /api/workspaces/{workspaceId}/teams', at(inWorkspace('/teams'), { name: 'x', prefix: 'QQR' })),
  secret(
    'PATCH /api/workspaces/{workspaceId}/teams/{teamId}',
    at((t) => `/api/workspaces/${t.workspace}/teams/${t.team}`, { name: 'x' }),
  ),
  secret(
    'GET /api/workspaces/{workspaceId}/teams/{teamId}/members',
    at((t) => `/api/workspaces/${t.workspace}/teams/${t.team}/members`),
  ),
  secret(
    'PUT /api/workspaces/{workspaceId}/teams/{teamId}/members/{userId}',
    at((t) => `/api/workspaces/${t.workspace}/teams/${t.team}/members/${t.person}`),
  ),
  secret(
    'DELETE /api/workspaces/{workspaceId}/teams/{teamId}/members/{userId}',
    at((t) => `/api/workspaces/${t.workspace}/teams/${t.team}/members/${t.person}`),
  ),
  shared(
    'DELETE /api/labels/{labelId}',
    at((t) => `/api/labels/${t.label}`),
  ),
  shared(
    'POST /api/labels/{labelId}/merge',
    at((t) => `/api/labels/${t.label}/merge`, { into_label_id: MISSING }),
  ),
  // Templates, saved views and notifications.
  shared('GET /api/workspaces/{workspaceId}/templates', at(inWorkspace('/templates'))),
  shared('POST /api/workspaces/{workspaceId}/templates', at(inWorkspace('/templates'), { name: 'x' })),
  secret(
    'GET /api/templates/{templateId}',
    at((t) => `/api/templates/${t.template}`),
  ),
  secret(
    'PATCH /api/templates/{templateId}',
    at((t) => `/api/templates/${t.template}`, { name: 'x' }),
  ),
  secret(
    'DELETE /api/templates/{templateId}',
    at((t) => `/api/templates/${t.template}`),
  ),
  shared('GET /api/workspaces/{workspaceId}/views', at(inWorkspace('/views'))),
  shared(
    'POST /api/workspaces/{workspaceId}/views',
    at(inWorkspace('/views'), { name: 'x', scope: 'my_issues', filters: { version: 2, match: 'all', conditions: [] } }),
  ),
  secret(
    'GET /api/views/{viewId}',
    at((t) => `/api/views/${t.view}`),
  ),
  secret(
    'PATCH /api/views/{viewId}',
    at((t) => `/api/views/${t.view}`, { name: 'x' }),
  ),
  secret(
    'DELETE /api/views/{viewId}',
    at((t) => `/api/views/${t.view}`),
  ),
  shared('GET /api/workspaces/{workspaceId}/dashboards', at(inWorkspace('/dashboards'))),
  shared('POST /api/workspaces/{workspaceId}/dashboards', at(inWorkspace('/dashboards'), { name: 'x' })),
  secret(
    'GET /api/dashboards/{dashboardId}',
    at((t) => `/api/dashboards/${t.dashboard}`),
  ),
  secret(
    'PATCH /api/dashboards/{dashboardId}',
    at((t) => `/api/dashboards/${t.dashboard}`, { name: 'x' }),
  ),
  secret(
    'DELETE /api/dashboards/{dashboardId}',
    at((t) => `/api/dashboards/${t.dashboard}`),
  ),
  secret(
    'PUT /api/notifications/{notificationId}/snooze',
    at((t) => `/api/notifications/${t.notification}/snooze`, { until: '2030-01-01T00:00:00.000Z' }),
  ),
  secret(
    'PUT /api/notifications/{notificationId}/read',
    at((t) => `/api/notifications/${t.notification}/read`, { read: false }),
  ),
  secret(
    'PUT /api/notifications/{notificationId}/archived',
    at((t) => `/api/notifications/${t.notification}/archived`, { archived: true }),
  ),
  secret(
    'DELETE /api/notifications/{notificationId}',
    at((t) => `/api/notifications/${t.notification}`),
  ),
];

describe.runIf(hasTestDatabase)('leak suite: the resource API, with API tokens', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let world: World;
  let targets: Targets;
  const secrets = {} as Record<Viewer, Record<ApiTokenScope, string>>;
  /** Tokens of the people who are in both workspaces, made for the other one, X. */
  const elsewhere = {} as Record<(typeof IN_BOTH)[number], string>;

  beforeAll(async () => {
    app = await startApp(database.url);
    world = await createWorld(database.db, app);
    const tokens = app.get(ApiTokenService);
    for (const viewer of viewers) {
      const made = {} as Record<ApiTokenScope, string>;
      for (const scope of ['read', 'read_write'] as const) {
        const name = `${viewer} ${scope}`;
        made[scope] = (await tokens.create(world.people[viewer], { name, scope, expiresInDays: 30 })).secret;
      }
      secrets[viewer] = made;
    }
    for (const viewer of IN_BOTH) {
      const userId = world.people[viewer];
      await createWorkspaceMember(database.db, { workspaceId: world.otherWorkspaceId, userId, role: 'owner' });
      const input = { name: `${viewer} elsewhere`, scope: 'read_write' as const, expiresInDays: 30 };
      elsewhere[viewer] = (await tokens.create(userId, input, world.otherWorkspaceId)).secret;
    }
    const row = (entity: string, name: string) => {
      const found = world.rows.find((each) => each.entity === entity && each.name === name);
      if (!found) throw new Error(`The world has no ${entity} "${name}"`);
      return found.id;
    };
    const status = world.rows.find((each) => each.entity === 'team_status' && each.needles[0]?.includes('status-b'));
    // A file of each on the secret issue and the secret document, as their owner sends them.
    const upload = async (path: string) => {
      const sent = await as(app, world.people.owner)
        .raw(path, 'zq-file-bytes')
        .set('Content-Type', 'application/octet-stream')
        .set('X-File-Name', 'zq-file.txt');
      expect(sent.status, JSON.stringify(sent.body)).toBe(201);
      return sent.body.id as string;
    };
    targets = {
      issue: world.ids.issueS,
      comment: world.ids.commentS,
      project: world.ids.projectS,
      milestone: world.ids.milestoneS,
      update: world.ids.updateS,
      updateComment: world.ids.updateCommentS,
      document: world.ids.documentS,
      documentComment: world.ids.documentCommentS,
      template: world.ids.templateS,
      view: row('saved_view', 'saved view of S'),
      dashboard: row('dashboard', 'dashboard of a member of S'),
      team: world.ids.teamB,
      status: status?.id ?? '',
      cycle: row('cycle', 'cycle of team B'),
      label: world.ids.labelId,
      initiative: world.ids.initiativeId,
      initiativeUpdate: row('initiative_update', 'update of the initiative'),
      notification: notificationNamed(world, 'projectMember', 'secret'),
      person: world.people.nonMember,
      file: await upload(`/api/issues/${world.ids.issueS}/attachments`),
      documentFile: await upload(`/api/documents/${world.ids.documentS}/attachments`),
      workspace: world.workspaceId,
    };
    await database.db.delete(rateLimitCounter);
  });
  afterAll(() => app?.close());

  const label = (viewer: Viewer) => `${viewer} (${viewerKinds[viewer]})`;

  const send = (viewer: Viewer, scope: ApiTokenScope, each: Case) => sendWith(secrets[viewer][scope], each);

  const sendWith = (token: string, each: Case) => {
    const [method] = each.route.split(' ') as [string];
    const http = request(app.getHttpServer());
    const verb = method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
    const call = http[verb](each.path(targets)).set('Authorization', `Bearer ${token}`);
    if (method === 'GET') return call;
    // A file's body is its bytes.
    if (each.route.startsWith('POST') && each.route.endsWith('/attachments')) {
      return call.set('Content-Type', 'application/octet-stream').send('zq-new-bytes');
    }
    return each.body ? call.send(each.body(targets)) : call;
  };

  const expectNothingHidden = (viewer: Viewer, answer: string, where: string) => {
    for (const row of world.rows.filter((each) => !each.to.includes(viewer))) {
      for (const needle of row.needles) expectAbsent(answer, needle, `${label(viewer)} on ${where}`);
    }
  };

  const lastSeq = async () =>
    (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, world.workspaceId)))[0]
      ?.lastSeq;

  it('has a case for each of its routes, once', () => {
    expect(new Set(CASES.map((each) => each.route)).size).toBe(CASES.length);
  });

  it.each(CASES)('$route: is 404 to anyone outside the workspace, and writes nothing', async (each) => {
    const before = await lastSeq();
    for (const viewer of OUTSIDE) {
      const response = await send(viewer, 'read_write', each);
      expect(response.status, `${label(viewer)} ${response.text}`).toBe(404);
      expectNothingHidden(viewer, response.text, each.route);
    }
    expect(await lastSeq()).toBe(before);
  });

  it.each(CASES.filter((each) => each.hidden))(
    '$route: is 404 to a member who may not reach what it names, and writes nothing',
    async (each) => {
      const before = await lastSeq();
      const response = await send('teamMember', 'read_write', each);
      expect(response.status, response.text).toBe(404);
      expectNothingHidden('teamMember', response.text, each.route);
      expect(await lastSeq()).toBe(before);
    },
  );

  it.each(CASES.filter((each) => !each.route.startsWith('GET ')))(
    '$route: is 403 to a read token, whoever sends it, and writes nothing',
    async (each) => {
      const before = await lastSeq();
      for (const viewer of viewers) {
        const response = await send(viewer, 'read', each);
        expect(response.status, `${label(viewer)} ${response.text}`).toBe(403);
      }
      expect(await lastSeq()).toBe(before);
    },
  );

  it.each(CASES.filter((each) => each.hidden && each.route.startsWith('GET ') && !each.route.includes('{versionId}')))(
    '$route: answers who may reach it, so the 404 above is about the person',
    async (each) => {
      // The other team's rows are its member's; everything else hidden is the private project member's.
      const viewer =
        each.path(targets).includes(targets.team) || each.route.includes('cycles')
          ? 'otherTeamMember'
          : 'projectMember';
      const response = await send(viewer, 'read', each);
      expect(response.status, response.text).toBe(200);
    },
  );

  /** Nothing of W in an answer, whoever the person is: the token is not for W. */
  const expectNothingOfW = (answer: string, where: string) => {
    for (const row of world.rows.filter((each) => each.workspace === 'W')) {
      for (const needle of row.needles) expectAbsent(answer, needle, where);
    }
  };

  it.each(CASES)('$route: is 404 to a token of another workspace, and writes nothing', async (each) => {
    const before = await lastSeq();
    for (const viewer of IN_BOTH) {
      const response = await sendWith(elsewhere[viewer], each);
      expect(response.status, `${viewer} ${response.text}`).toBe(404);
      expectNothingOfW(response.text, each.route);
    }
    expect(await lastSeq()).toBe(before);
  });

  // In X itself, a row of W can still be named in a body or a query.
  it('takes no row of W for a reference in X', async () => {
    const token = elsewhere.projectMember;
    const x = `/api/workspaces/${world.otherWorkspaceId}`;
    const own = (name: string) => {
      const found = world.rows.find((each) => each.name === name);
      if (!found) throw new Error(`The world has no ${name}`);
      return found.id;
    };
    const call = (method: 'get' | 'post' | 'put' | 'patch', path: string, body?: object) => {
      const sent = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
      return body ? sent.send(body) : sent;
    };
    const made = async (path: string, body: object) => {
      const response = await call('post', `${x}${path}`, body);
      expect(response.status, `${path} ${response.text}`).toBe(201);
      return response.body.id as string;
    };
    const page = await made('/documents', { title: 'In X' });
    const filters = { version: 2, match: 'all', conditions: [] };
    const view = await made('/views', { name: 'In X', scope: 'my_issues', filters });
    const board = await made('/dashboards', { name: 'In X' });
    const before = await lastSeq();
    const writes: [string, 'post' | 'put' | 'patch', string, object][] = [
      ['a document in a team of W', 'post', `${x}/documents`, { title: 'x', team_id: world.ids.teamB }],
      ['a document in a project of W', 'post', `${x}/documents`, { title: 'x', project_id: world.ids.projectS }],
      ['a document under one of W', 'post', `${x}/documents`, { title: 'x', parent_id: world.ids.documentS }],
      ['a move under a document of W', 'put', `/api/documents/${page}/location`, { parent_id: world.ids.documentS }],
      ['a move to a project of W', 'put', `/api/documents/${page}/location`, { project_id: world.ids.projectS }],
      ['a project in a team of W', 'post', `${x}/projects`, { team_id: world.ids.teamB, name: 'x', prefix: 'QQS' }],
      ['a sub-team of a team of W', 'post', `${x}/teams`, { name: 'x', prefix: 'QQT', parent_id: world.ids.teamB }],
      [
        'a move to a project of W',
        'post',
        `/api/issues/${own('issue of workspace X')}/move`,
        { project_id: world.ids.projectS },
      ],
      ['a template of a team of W', 'post', `${x}/templates`, { name: 'x', team_id: world.ids.teamB }],
      ['a view of a team of W', 'post', `${x}/views`, { name: 'x', scope: 'team', team_id: world.ids.teamB, filters }],
      ['a view shared with a team of W', 'patch', `/api/views/${view}`, { shared_with_team_id: world.ids.teamB }],
      [
        'a dashboard shared with a team of W',
        'patch',
        `/api/dashboards/${board}`,
        { shared_with_team_id: world.ids.teamB },
      ],
      [
        'a project of W in an initiative of X',
        'put',
        `/api/initiatives/${own('initiative of workspace X')}/projects/${world.ids.projectS}`,
        {},
      ],
      [
        'a duplicate of an issue of W',
        'put',
        `/api/issues/${own('issue of workspace X')}/duplicate-of`,
        { issue: world.ids.issueS },
      ],
    ];
    for (const [what, method, path, body] of writes) {
      const response = await call(method, path, body);
      expect(response.status, `${what} ${response.text}`).toBeGreaterThanOrEqual(400);
      expect(response.status, `${what} ${response.text}`).toBeLessThan(500);
      expectNothingOfW(response.text, what);
    }
    for (const query of [`team_id=${world.ids.teamB}`, `project_id=${world.ids.projectS}`]) {
      const listed = await call('get', `${x}/documents?${query}`);
      expect(listed.body.items ?? [], query).toEqual([]);
      expectNothingOfW(listed.text, query);
    }
    expect(await lastSeq()).toBe(before);
  });

  describe('the lists of a workspace', () => {
    const lists = [
      ['documents', 'document'],
      ['initiatives', 'initiative'],
      ['templates', 'issue_template'],
      ['views', 'saved_view'],
      ['dashboards', 'dashboard'],
    ] as const;

    it.each(lists)(
      'GET /api/workspaces/{workspaceId}/%s: exactly the rows the person may see',
      async (path, entity) => {
        for (const viewer of CURRENT) {
          const response = await send(viewer, 'read', {
            route: 'GET list',
            hidden: false,
            path: (t) => `/api/workspaces/${t.workspace}/${path}?limit=100`,
          });
          expect(response.status, label(viewer)).toBe(200);
          const listed = (response.body.items as { id: string }[]).map((item) => item.id).sort();
          const expected = world.rows
            .filter((row) => row.entity === entity && row.workspace === 'W' && row.to.includes(viewer))
            .map((row) => row.id)
            .sort();
          expect(listed, label(viewer)).toEqual(expected);
          expectNothingHidden(viewer, response.text, path);
        }
      },
    );

    it('GET /api/initiatives/{initiativeId}: names only the projects the person may see', async () => {
      const response = await send('teamMember', 'read', {
        route: 'GET initiative',
        hidden: false,
        path: (t) => `/api/initiatives/${t.initiative}`,
      });
      expect(response.status).toBe(200);
      expect(response.body.project_ids).toEqual([world.ids.projectP]);
    });

    it('takes no view of another person, or of a project the person can not see, for the issue list', async () => {
      const response = await send('teamMember', 'read', {
        route: 'GET issues',
        hidden: true,
        path: (t) => `/api/workspaces/${t.workspace}/issues?view_id=${t.view}`,
      });
      expect(response.status).toBe(404);
      expectNothingHidden('teamMember', response.text, 'the issue list by view');
    });
  });
});
