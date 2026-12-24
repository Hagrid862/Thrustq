import type { INestApplication } from '@nestjs/common';
import { apiErrorSchema, type SyncEntity, syncEntities } from '@thrustq/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createWorld,
  expectAbsent,
  heldOf,
  NOTHING,
  type PullAnswer,
  pull,
  startApp,
  type TrackedRow,
  type Viewer,
  viewerKinds,
  viewers,
  type World,
} from './world.js';

// Success criterion 2, the server's half (#211): every read path that reaches a person through `POST /api/sync/pull`,
// as every kind of person (the owner, a member of the private project, a member without access to it, a member
// outside the team, a member of another team, a former member, a member of another workspace, someone in no
// workspace). The web client reads only its local copy, so what pull sends is everything search, `⌘K`, the list, the
// board, My issues, an issue page, the old-ID redirect, Activity, comments and a copied prompt can ever show.
//
// Each test names one path of the criterion (the data model's "Read paths that must use it") and checks, for every
// person and every kind of pull, that each row of the world reaches exactly the people it is declared for.
// `world.ts` has the declaration. A path with a route of its own is in `rest-paths.spec.ts`.

const MODES = ['first sync', 'up-to-date client, whole log', 'client holding nothing, whole log'] as const;
type Mode = (typeof MODES)[number];

/** Whether the person is a current member of the workspace the pull names. */
const isMemberOf = (viewer: Viewer, workspace: 'W' | 'X') =>
  workspace === 'W'
    ? (['owner', 'teamMember', 'projectMember', 'nonMember', 'otherTeamMember'] as Viewer[]).includes(viewer)
    : viewer === 'outsider';

/** One path of the criterion and the rows it reads. */
interface ReadPath {
  readonly name: string;
  readonly reads: (row: TrackedRow) => boolean;
}

const entities =
  (...names: SyncEntity[]) =>
  (row: TrackedRow) =>
    names.includes(row.entity);

const READ_PATHS: readonly ReadPath[] = [
  { name: 'list and board: the issues of a project', reads: entities('issue', 'project') },
  { name: 'direct URL: the issue page by its id', reads: entities('issue') },
  {
    name: 'old-ID redirect: an alias leads to the issue only for who sees its current project',
    reads: entities('issue_alias'),
  },
  {
    name: 'Activity: entries and the references that name a project',
    reads: entities('activity_event', 'activity_event_ref'),
  },
  { name: 'comments: under the issue’s current project', reads: entities('comment') },
  { name: 'reactions: under the issue’s current project', reads: entities('reaction') },
  {
    name: 'comments and reactions on project updates: under the update’s project',
    reads: entities('project_update_comment', 'project_update_reaction'),
  },
  { name: 'labels on an issue: under the issue’s project', reads: entities('issue_label') },
  {
    name: 'relations: the row reaches only people who can see both issues, and follows a move',
    reads: entities('issue_relation'),
  },
  {
    name: 'My issues and the new marker: the person’s own, and only while they see the project',
    reads: entities('assignment_marker', 'issue'),
  },
  { name: 'saved views: the owner’s, or the people of the team they are shared with', reads: entities('saved_view') },
  {
    name: 'Inbox, subscriptions and notification switches: the person’s own, and only about issues they see',
    reads: entities('notification', 'issue_subscription', 'issue_reminder', 'notification_preference'),
  },
  { name: 'collapsed list groups: the person’s own setting', reads: entities('group_collapse') },
  { name: 'favorites: the person’s own list', reads: entities('favorite') },
  { name: 'documents and their comments: where their place is', reads: entities('document', 'document_comment') },
  { name: 'pull request panel: the links under the issue’s current project', reads: entities('issue_git_link') },
  {
    name: 'archived projects: still there for who sees them, nothing for anyone else',
    reads: (row) => row.name.includes('archived'),
  },
  { name: 'project members: the list of a private project', reads: entities('project_member') },
  { name: 'teams: the team scope', reads: entities('team', 'team_member') },
  {
    name: 'workspace scope: the workspace, its people and labels',
    reads: entities('workspace', 'user', 'workspace_member', 'label', 'git_settings'),
  },
  {
    name: 'search, ⌘K and assignee candidates: read the local copy, which is only what pull sent',
    reads: () => true,
  },
  {
    name: 'copied prompt: built from the issue, comments, labels and Activity of the local copy',
    reads: entities('issue', 'comment', 'issue_label', 'activity_event', 'activity_event_ref', 'issue_alias'),
  },
];

describe.runIf(hasTestDatabase)('leak suite: POST /api/sync/pull, every read path', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let world: World;
  /** `answers.get(viewer + workspace + mode)`. */
  const answers = new Map<string, PullAnswer>();
  const keyOf = (viewer: Viewer, workspace: 'W' | 'X', mode: Mode) => `${viewer} ${workspace} ${mode}`;

  beforeAll(async () => {
    app = await startApp(database.url);
    world = await createWorld(database.db, app);
    for (const workspace of ['W', 'X'] as const) {
      const workspaceId = workspace === 'W' ? world.workspaceId : world.otherWorkspaceId;
      for (const viewer of viewers) {
        const userId = world.people[viewer];
        const first = await pull(app, userId, workspaceId, null);
        answers.set(keyOf(viewer, workspace, 'first sync'), first);
        answers.set(
          keyOf(viewer, workspace, 'up-to-date client, whole log'),
          await pull(app, userId, workspaceId, '0', heldOf(first)),
        );
        answers.set(
          keyOf(viewer, workspace, 'client holding nothing, whole log'),
          await pull(app, userId, workspaceId, '0', NOTHING),
        );
      }
    }
  });

  afterAll(() => app?.close());

  const answerOf = (viewer: Viewer, workspace: 'W' | 'X', mode: Mode) => {
    const answer = answers.get(keyOf(viewer, workspace, mode));
    if (!answer) throw new Error(`no answer for ${keyOf(viewer, workspace, mode)}`);
    return answer;
  };

  /** The `entity id` of every upsert and every delete of an answer. */
  function entries(answer: PullAnswer) {
    const upserts = new Set<string>();
    const deletes = new Set<string>();
    for (const change of answer.parsed?.changes ?? []) {
      (change.op === 'upsert' ? upserts : deletes).add(`${change.entity} ${change.id}`);
    }
    return { upserts, deletes };
  }

  it('is not vacuous: the world has a row of every synced entity, and every kind of person is told apart', () => {
    expect([...new Set(world.rows.map((row) => row.entity))].sort()).toEqual([...syncEntities].sort());
    // The people who see the private project and the ones who don't are both there, so a path that returns nothing to
    // everyone fails its presence checks below.
    expect(world.rows.some((row) => row.to.includes('projectMember') && !row.to.includes('teamMember'))).toBe(true);
    expect(world.rows.some((row) => row.once.length > 0)).toBe(true);
    expect(Object.keys(viewerKinds).sort()).toEqual([...viewers].sort());
  });

  describe.each(READ_PATHS)('$name', ({ reads }) => {
    for (const mode of MODES) {
      for (const workspace of ['W', 'X'] as const) {
        it(`${mode}, workspace ${workspace}: each row reaches exactly the people it is for`, () => {
          const rows = world.rows.filter((row) => row.workspace === workspace && reads(row));
          if (workspace === 'W') expect(rows.length, 'the path reads no row of the world').toBeGreaterThan(0);
          for (const viewer of viewers) {
            const answer = answerOf(viewer, workspace, mode);
            if (!isMemberOf(viewer, workspace)) {
              expect(answer.status, `${viewer} (${viewerKinds[viewer]}) is not in workspace ${workspace}`).toBe(404);
              continue;
            }
            expect(answer.status, `${viewer} (${viewerKinds[viewer]}): ${JSON.stringify(answer.body)}`).toBe(200);
            const { upserts, deletes } = entries(answer);
            for (const row of rows) {
              const key = `${row.entity} ${row.id}`;
              const label = `${viewer} (${viewerKinds[viewer]}), ${row.name}`;
              if (row.to.includes(viewer)) {
                expect(upserts.has(key), `${label}: must receive the row`).toBe(true);
              } else {
                expect(upserts.has(key), `${label}: must not receive the row`).toBe(false);
                // A person who once had the row may be told it is gone, with its id, never the row.
                if (!row.once.includes(viewer))
                  expect(deletes.has(key), `${label}: must not hear of the row`).toBe(false);
              }
            }
          }
        });
      }
    }
  });

  describe('no hidden row is named anywhere in an answer', () => {
    for (const mode of MODES) {
      it(`${mode}: no id or text of a row the person may not have, in any field, also not in a purge or a bootstrap`, () => {
        for (const viewer of viewers) {
          for (const workspace of ['W', 'X'] as const) {
            const answer = answerOf(viewer, workspace, mode);
            const body = JSON.stringify(answer.body);
            for (const row of world.rows.filter((candidate) => candidate.workspace === workspace)) {
              if (row.to.includes(viewer)) continue;
              const label = `${viewer} (${viewerKinds[viewer]}), ${row.name}`;
              for (const needle of row.needles) expectAbsent(body, needle, `${label}: text`);
              // An id may appear only as the `delete` of a row the person once had.
              if (!row.once.includes(viewer)) expectAbsent(body, row.id, `${label}: id`);
            }
          }
        }
      });
    }
  });

  describe('a person who is not in the workspace', () => {
    it('gets the answer of a workspace that does not exist: 404 not_found, whoever they are', async () => {
      const missing = '0193f500-0000-7000-8000-00000000dead';
      const reference = await pull(app, world.people.stranger, missing, null);
      expect(reference.status).toBe(404);
      for (const viewer of ['former', 'outsider', 'stranger'] as const) {
        const answer = answerOf(viewer, 'W', 'first sync');
        expect(answer.status, viewer).toBe(404);
        expect(apiErrorSchema.parse(answer.body).code, viewer).toBe('not_found');
        const { requestId: _own, ...body } = apiErrorSchema.parse(answer.body);
        const { requestId: _theirs, ...expected } = apiErrorSchema.parse(reference.body);
        expect(body, `${viewer}: the same body as for a workspace that does not exist`).toEqual(expected);
      }
    });

    it('is refused without a session: 401, and nothing of the workspace in the body', async () => {
      const response = await pullWithoutSession();
      expect(response.status).toBe(401);
      expect(JSON.stringify(response.body)).not.toContain(world.workspaceId);
    });

    async function pullWithoutSession() {
      const { default: request } = await import('supertest');
      return request(app.getHttpServer())
        .post('/api/sync/pull')
        .send({ protocol_version: 1, workspace_id: world.workspaceId, cursor: null, held: NOTHING });
    }
  });
});
