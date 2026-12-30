import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationName,
  type PullResponse,
  pullResponseSchema,
  pushResponseSchema,
  SYNC_BUILD,
  SYNC_BUILD_HEADER,
  SYNC_USER_HEADER,
  type SyncChange,
} from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createActivityEvent,
  createGroupCollapse,
  createIssue,
  createNotification,
  createNotificationPreference,
  createWorkspaceMember,
} from '../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../test/leak.js';

/** The closed lists of the web build from before migration 0026. A value outside them fails its whole pull. */
const KNOWN: Record<string, readonly unknown[]> = {
  'issue.status': ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'],
  'group_collapse.status': ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'],
  'workspace_member.role': ['owner', 'member'],
  'notification.type': ['assigned', 'mentioned', 'commented', 'status_changed'],
  'notification_preference.type': ['assigned', 'mentioned', 'commented', 'status_changed'],
  'team.cycle_length_weeks': [1, 2, 3, 4],
  'activity_event.kind': [
    'issue_created',
    'title_changed',
    'description_changed',
    'status_changed',
    'priority_changed',
    'assignee_changed',
    'label_added',
    'label_removed',
    'due_date_changed',
    'parent_changed',
    'cycle_changed',
    'cycle_rollover',
    'moved',
    'comment_created',
    'comment_edited',
    'comment_deleted',
    'relation_added',
    'relation_removed',
  ],
};

/** `entity.column=value` of everything that build can't read. */
function unreadable(changes: readonly SyncChange[]): string[] {
  return changes.flatMap((change) => {
    if (change.op !== 'upsert') return [];
    const row = change.row as Record<string, unknown>;
    return Object.entries(KNOWN).flatMap(([name, values]) => {
      const [entity, column = ''] = name.split('.');
      return entity === change.entity && !values.includes(row[column]) ? [`${name}=${row[column]}`] : [];
    });
  });
}

const rowOf = (changes: readonly SyncChange[], id: string) =>
  changes.flatMap((change) => (change.op === 'upsert' && change.id === id ? [change.row] : []))[0];

describe.runIf(hasTestDatabase)('POST /api/sync/pull of a web build from before migration 0026', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;
  let userId: string;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    fixture = await createLeakFixture(database.db);
    userId = fixture.viewers.owner.actor.userId;
  });

  afterAll(() => app?.close());

  /** `previous` names its person but not the lists it knows (`SYNC_BUILD_HEADER`). */
  type Build = 'earlier' | 'previous' | 'current';
  const post = (path: string, body: object, build: Build) => {
    const sent = request(app.getHttpServer()).post(`/api/sync/${path}`).set(TEST_USER_HEADER, userId);
    if (build !== 'earlier') sent.set(SYNC_USER_HEADER, userId);
    if (build === 'current') sent.set(SYNC_BUILD_HEADER, String(SYNC_BUILD));
    return sent.send({ protocol_version: 1, workspace_id: fixture.workspace.id, ...body }).expect(200);
  };

  type Changes = Extract<PullResponse, { type: 'changes' }>;
  const pull = async (build: Build, after?: Changes): Promise<Changes> => {
    const held = { teams: after?.bootstrap.teams ?? [], projects: after?.bootstrap.projects ?? [] };
    const { body } = await post('pull', { cursor: after?.cursor ?? null, held }, build);
    return pullResponseSchema.parse(body) as Changes;
  };

  const push = async (...mutations: [MutationName, object][]) => {
    const { body } = await post(
      'push',
      {
        client_id: '0193f000-0000-7000-8000-00000000c0e1',
        mutations: mutations.map(([name, args], i) => ({
          mutation_id: `0193f000-0000-7000-8000-00000000e0${10 + i}`,
          name,
          args,
        })),
      },
      'current',
    );
    const answer = pushResponseSchema.parse(body);
    expect(answer.type === 'results' && answer.results.map(({ status }) => status)).toEqual(
      mutations.map(() => 'applied'),
    );
  };

  it('answers what others do with new features in values that build knows', async () => {
    const before = await pull('earlier');
    const triaged = fixture.public.issue.id;
    const archived = await createIssue(database.db, { projectId: fixture.public.project.id, status: 'done' });
    await push(
      ['issue.set_status', { issue_id: triaged, status: 'triage' }],
      ['issue.archive', { issue_id: archived.id }],
      [
        'team.set_cycle_settings',
        { team_id: fixture.team.id, cycles_enabled: true, cycle_length_weeks: 6, cycle_start_weekday: 1 },
      ],
    );

    const current = await pull('current', before);
    expect(new Set(unreadable(current.changes))).toEqual(
      new Set(['issue.status=triage', 'activity_event.kind=archived', 'team.cycle_length_weeks=6']),
    );

    const earlier = await pull('earlier', before);
    expect(unreadable(earlier.changes)).toEqual([]);
    expect(earlier.cursor).toBe(current.cursor);
    expect(rowOf(earlier.changes, triaged)).toMatchObject({ status: 'backlog' });
    expect(rowOf(earlier.changes, fixture.team.id)).toMatchObject({ cycle_length_weeks: 4 });
    const moved = earlier.changes.flatMap((change) =>
      change.op === 'upsert' && change.entity === 'activity_event' && change.row.issue_id === triaged
        ? [change.row]
        : [],
    );
    expect(moved.map(({ kind, data }) => ({ kind, data }))).toEqual([
      { kind: 'status_changed', data: expect.objectContaining({ to: 'backlog' }) },
    ]);
  });

  it('answers a first sync in values that build knows, and leaves nothing out for a current one', async () => {
    const { db } = database;
    const workspaceId = fixture.workspace.id;
    const issueId = fixture.public.issue.id;
    await createWorkspaceMember(db, { workspaceId, role: 'admin' });
    const kept = await createActivityEvent(db, { issueId, actorId: userId, kind: 'title_changed' });
    await createActivityEvent(db, { issueId, actorId: userId, kind: 'estimate_changed' });
    await createIssue(db, { projectId: fixture.public.project.id, status: 'duplicate' });
    await createNotification(db, { workspaceId, userId, issueId, type: 'due_soon' });
    await createNotificationPreference(db, { workspaceId, userId, type: 'reacted' });
    await createGroupCollapse(db, { workspaceId, userId, status: 'triage' });

    const current = await pull('current');
    expect(new Set(unreadable(current.changes).map((name) => name.split('=')[0]))).toEqual(new Set(Object.keys(KNOWN)));

    const earlier = await pull('earlier');
    expect(unreadable(earlier.changes)).toEqual([]);
    expect(rowOf(earlier.changes, kept.id)).toEqual(rowOf(current.changes, kept.id));
    // Only rows with nothing to show are left out: every issue, team and member is there.
    const ids = ({ changes }: Changes, entity: string) =>
      changes.filter((change) => change.entity === entity).map((change) => change.id);
    for (const entity of ['issue', 'team', 'project', 'workspace_member', 'user', 'comment']) {
      expect(ids(earlier, entity), entity).toEqual(ids(current, entity));
    }
  });

  it('leaves what a build does not know out of its first sync and its later pulls, and nothing out for one that does', async () => {
    const { db } = database;
    const workspaceId = fixture.workspace.id;
    const start = await pull('current');
    const assigned = await createNotification(db, {
      workspaceId,
      userId,
      issueId: fixture.public.issue.id,
      type: 'assigned',
    });
    const result = await createNotification(db, {
      workspaceId,
      userId,
      issueId: fixture.public.issue.id,
      type: 'pull_request',
    });
    const preference = await createNotificationPreference(db, { workspaceId, userId, type: 'pull_request' });
    await push(['notification.mark_read', { notification_id: result.id }]);
    await push(['notification_preference.set', { type: 'pull_request', in_app: false }]);
    await push(['notification.mark_unread', { notification_id: assigned.id }]);

    for (const build of ['previous', 'earlier'] as const) {
      const first = await pull(build);
      expect(rowOf(first.changes, result.id), build).toBeUndefined();
      expect(rowOf(first.changes, preference.id), build).toBeUndefined();
      expect(rowOf(first.changes, assigned.id), build).toBeDefined();
      const later = await pull(build, start);
      expect(rowOf(later.changes, result.id), build).toBeUndefined();
    }
    const current = await pull('current');
    expect(rowOf(current.changes, result.id)).toBeDefined();
    expect(rowOf(current.changes, preference.id)).toBeDefined();
  });
});
