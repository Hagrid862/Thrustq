import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, type PullResponse, pullResponseSchema, type SyncEntity, syncEntities } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp, openApiDocument } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import {
  assignmentMarker,
  comment,
  issue,
  issueAlias,
  issueLabel,
  issueRelation,
  label,
  teamMember,
  workspaceCounter,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createComment,
  createIssue,
  createIssueLabel,
  createLabel,
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
  createWorkspaceMember,
} from '../test/factories.js';
import { createLeakFixture, expectNoLeak, type LeakFixture } from '../test/leak.js';
import { changes, pruneChanges } from './change-writer.js';
import { PullService } from './pull.service.js';
import { syncTables } from './sync-rows.js';

// `POST /api/sync/pull`: the cursor, the visibility filter at pull time, the collapse to current rows, the resets of a
// bad, expired or ahead cursor and of an inconsistent log (#155); purge, bootstrap with its snapshot, and the
// references a lost project leaves behind (#156); and that it all comes from one snapshot.

describe.runIf(hasTestDatabase)('POST /api/sync/pull', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    fixture = await createLeakFixture(database.db);
    // The fixture's rows were inserted without changes: log them, as their mutations would have.
    await record('project', fixture.public.project.id, fixture.private.project.id);
    await record('issue', fixture.public.issue.id, fixture.private.issue.id);
    await record('comment', fixture.public.comment.id, fixture.private.comment.id);
  });

  afterAll(() => app?.close());
  afterEach(() => vi.restoreAllMocks());

  const workspaceId = () => fixture.workspace.id;
  const owner = () => fixture.viewers.owner.actor.userId;
  const inTeam = () => fixture.viewers.teamMember.actor.userId;

  /** Writes an upsert change of each row, as a mutation would after writing it. */
  async function record(entity: SyncEntity, ...ids: string[]) {
    await database.db.transaction((tx) => changes.upsert(tx, entity, ids));
  }

  const lastSeq = async (id = workspaceId()) =>
    (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, id)))[0]?.lastSeq ?? 0;

  const send = (userId: string | null, body: Record<string, unknown>) => {
    const call = request(app.getHttpServer()).post('/api/sync/pull');
    return (userId ? call.set(TEST_USER_HEADER, userId) : call).send(body);
  };

  interface Held {
    readonly teams: readonly string[];
    readonly projects: readonly string[];
  }
  const NOTHING: Held = { teams: [], projects: [] };

  const pullBody = (cursor: string | null, workspace = workspaceId(), held: Held = NOTHING) => ({
    protocol_version: 1,
    workspace_id: workspace,
    cursor,
    held,
  });

  /**
   * What a client of `userId` holds once it is up to date: the scopes a first sync would bootstrap now. Nothing for
   * someone the pull refuses. A pull with these held sets has no purge and no bootstrap.
   */
  async function heldNow(userId: string, workspace = workspaceId()): Promise<Held> {
    const response = await send(userId, pullBody(null, workspace));
    if (response.status !== 200) return NOTHING;
    const answer = pullResponseSchema.parse(response.body);
    if (answer.type !== 'changes') return NOTHING;
    return { teams: answer.bootstrap.teams, projects: answer.bootstrap.projects };
  }

  /**
   * Pulls as `userId` and returns the parsed `200` answer. With a cursor, the client holds `held`, by default what it
   * would hold if it were up to date, so the answer is the plain incremental changes.
   */
  async function pull(
    userId: string,
    cursor: string | null,
    workspace = workspaceId(),
    held?: Held,
  ): Promise<PullResponse> {
    const holding = cursor === null ? NOTHING : (held ?? (await heldNow(userId, workspace)));
    const response = await send(userId, pullBody(cursor, workspace, holding));
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return pullResponseSchema.parse(response.body);
  }

  async function pullChanges(userId: string, cursor: string | null, held?: Held, workspace = workspaceId()) {
    const answer = await pull(userId, cursor, workspace, held);
    if (answer.type !== 'changes') throw new Error(`expected changes, got ${JSON.stringify(answer)}`);
    return answer;
  }

  const ids = (answer: { changes: { entity: string; id: string; op: string }[] }) =>
    answer.changes.map(({ entity, id, op }) => `${op} ${entity} ${id}`);

  describe('the cursor', () => {
    it('answers the workspace last_seq as the cursor, and the changes after the one sent', async () => {
      const before = String(await lastSeq());
      const created = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'After' });
      await record('issue', created.id);

      const answer = await pullChanges(owner(), before);
      expect(answer.cursor).toBe(String(await lastSeq()));
      expect(ids(answer)).toEqual([`upsert issue ${created.id}`]);
      expect(answer.changes[0]).toMatchObject({
        row: { id: created.id, title: 'After', project_id: created.projectId },
      });
      expect(answer.purge).toEqual({ teams: [], projects: [] });
      expect(answer.bootstrap).toEqual({ workspace: false, teams: [], projects: [] });
    });

    it('returns no changes and the same cursor for the current cursor', async () => {
      const current = (await pullChanges(owner(), '0')).cursor;
      const again = await pullChanges(owner(), current);
      expect(again).toEqual({
        type: 'changes',
        cursor: current,
        purge: { teams: [], projects: [] },
        bootstrap: { workspace: false, teams: [], projects: [] },
        changes: [],
      });
    });

    it('sends a row in wire form: every column of the shared schema, timestamps with milliseconds, nothing else', async () => {
      const answer = await pullChanges(owner(), '0');
      const sent = answer.changes.find((entry) => entry.id === fixture.public.project.id);
      expect(sent).toMatchObject({ entity: 'project', op: 'upsert' });
      const row = sent?.op === 'upsert' ? (sent.row as Record<string, unknown>) : {};
      expect(Object.keys(row).sort()).toEqual(
        [
          'access',
          'archived_at',
          'color',
          'created_at',
          'description',
          'icon',
          'id',
          'lead_id',
          'name',
          'prefix',
          'priority',
          'start_date',
          'status',
          'target_date',
          'team_id',
          'updated_at',
          'workspace_id',
        ].sort(),
      );
      expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(row).not.toHaveProperty('next_issue_number');
    });

    it('collapses several changes of a row to its current row, at the place of its last change', async () => {
      const before = String(await lastSeq());
      const edited = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'First' });
      await record('issue', edited.id);
      const other = await createLabel(database.db, { workspaceId: workspaceId() });
      await record('label', other.id);
      await database.db.update(issue).set({ title: 'Second' }).where(eq(issue.id, edited.id));
      await record('issue', edited.id);

      const answer = await pullChanges(owner(), before);
      expect(ids(answer)).toEqual([`upsert label ${other.id}`, `upsert issue ${edited.id}`]);
      expect(answer.changes[1]).toMatchObject({ row: { title: 'Second' } });
    });

    it('sends a delete when the last change is one', async () => {
      const target = await createComment(database.db, { issueId: fixture.public.issue.id });
      await record('comment', target.id);
      const before = String(await lastSeq());
      await database.db.update(comment).set({ body: 'Edited' }).where(eq(comment.id, target.id));
      await record('comment', target.id);
      await database.db.transaction(async (tx) => {
        const removed = await tx.delete(comment).where(eq(comment.id, target.id)).returning();
        await changes.delete(tx, 'comment', removed);
      });

      expect(ids(await pullChanges(owner(), before))).toEqual([`delete comment ${target.id}`]);
    });

    it.each([
      ['not a number', 'abc', 'cursor_invalid'],
      ['negative', '-1', 'cursor_invalid'],
      ['a leading zero', '01', 'cursor_invalid'],
      ['beyond a safe integer', '9007199254740993', 'cursor_invalid'],
      ['ahead of the log', '999999', 'cursor_ahead'],
    ])('answers reset for a cursor that is %s', async (_name, cursor, reason) => {
      expect(await pull(owner(), cursor)).toEqual({ type: 'reset', reason });
    });

    // In a workspace of its own: a log that disagrees with the tables answers every later pull from before it reset.
    it('answers reset when the log and the tables disagree, never a guess', async () => {
      const { userId, workspaceId: own } = await createWorkspaceMember(database.db, { role: 'owner' });
      const ownTeam = await createTeam(database.db, { workspaceId: own });
      const [first, second] = [
        await createProject(database.db, { teamId: ownTeam.id }),
        await createProject(database.db, { teamId: ownTeam.id }),
      ];

      // Moved without its changes: the row's scope is not the one of its last change.
      const moved = await createIssue(database.db, { projectId: first?.id });
      await record('issue', moved.id);
      await database.db.execute(sql`update ${issue} set project_id = ${second?.id} where ${issue.id} = ${moved.id}`);
      expect(await pull(userId, '0', own)).toEqual({ type: 'reset', reason: 'inconsistent' });

      // Deleted without its change: the log still says the row exists.
      const gone = await createLabel(database.db, { workspaceId: own });
      const before = String(await lastSeq(own));
      await record('label', gone.id);
      await database.db.execute(sql`delete from ${label} where ${label.id} = ${gone.id}`);
      expect(await pull(userId, before, own)).toEqual({ type: 'reset', reason: 'inconsistent' });
    });
  });

  // After a rollback the log still has the changes of entities that only the newer build knew.
  it('passes over a change of an entity this build does not know, and keeps the cursor for it', async () => {
    const before = String(await lastSeq());
    const made = await createLabel(database.db, { workspaceId: workspaceId() });
    await database.db.transaction((tx) => changes.upsert(tx, 'label', made.id));
    // This build, without labels: only the change writer may write the log.
    const known = syncTables.label;
    delete syncTables.label;
    try {
      const answer = await pullChanges(owner(), before);
      expect(answer.changes).toEqual([]);
      // A tab of the newer build, still open, has not had the change: its cursor must not pass it.
      expect(answer.cursor).toBe(before);
    } finally {
      syncTables.label = known;
    }
    // Rolled forward again.
    const later = await pullChanges(owner(), before);
    expect(later.changes).toMatchObject([{ entity: 'label', id: made.id, op: 'upsert' }]);
    expect(later.cursor).toBe(String(await lastSeq()));
  });

  describe('visibility at pull time', () => {
    it('never sends a row from a project the person cannot see (leak test)', async () => {
      await expectNoLeak(fixture, (viewer) => send(viewer.actor.userId, pullBody('0', viewer.actor.workspaceId)));
    });

    it('answers 404 to someone who is not a current member, like a workspace that does not exist', async () => {
      const removed = fixture.viewers.removedMember.actor.userId;
      const response = await send(removed, pullBody('0'));
      expect(response.status).toBe(404);
      expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
      const missing = await send(owner(), pullBody('0', '01939000-0000-7000-8000-00000000ffff'));
      expect(missing.status).toBe(404);
    });

    it('sends a delete, not the row, when an issue moved to a project the person cannot see', async () => {
      const hidden = await createProject(database.db, { teamId: fixture.team.id, access: 'private' });
      const moving = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Moving away' });
      const note = await createComment(database.db, { issueId: moving.id, body: 'A note that must not follow' });
      const before = String(await lastSeq());
      await record('issue', moving.id);
      await record('comment', note.id);
      await database.db.transaction(async (tx) => {
        await tx.update(issue).set({ projectId: hidden.id }).where(eq(issue.id, moving.id));
        await changes.issueMoved(tx, { issueId: moving.id, fromProjectId: fixture.public.project.id });
      });

      const answer = await pullChanges(inTeam(), before);
      // The comment's last visible change is an upsert under the old project; its row is now in the hidden one.
      expect(ids(answer)).toEqual(expect.arrayContaining([`delete issue ${moving.id}`, `delete comment ${note.id}`]));
      expect(answer.changes.every((entry) => entry.op === 'delete')).toBe(true);
      expect(JSON.stringify(answer)).not.toContain('A note that must not follow');
      expect(JSON.stringify(answer)).not.toContain(hidden.id);

      // The owner sees both projects: the issue and its comment under the new one.
      const owners = await pullChanges(owner(), before);
      expect(ids(owners)).toEqual(expect.arrayContaining([`upsert issue ${moving.id}`, `upsert comment ${note.id}`]));
      expect(owners.changes.find((entry) => entry.id === moving.id)).toMatchObject({ row: { project_id: hidden.id } });
    });

    /** What `inTeam` holds, and the cursor to send next. */
    async function syncedInTeam() {
      const answer = await pullChanges(inTeam(), null);
      return {
        cursor: answer.cursor,
        held: { teams: answer.bootstrap.teams, projects: answer.bootstrap.projects },
        ids: new Set(answer.changes.map((entry) => entry.id)),
      };
    }

    it('sends a delete for every row removed while its issue was in a project the person cannot see', async () => {
      const hidden = await createProject(database.db, { teamId: fixture.team.id, access: 'private' });
      const shown = fixture.public.project.id;
      const [moving, other, tag] = [uuid7(), uuid7(), uuid7()];
      const note = uuid7();
      await push(owner(), 'issue.create', { id: moving, project_id: shown, title: 'Out and back' });
      await push(owner(), 'issue.create', { id: other, project_id: shown, title: 'Stays' });
      await push(owner(), 'label.create', { id: tag, name: `away ${tag}`, color: 'red' });
      await push(owner(), 'issue.add_label', { issue_id: moving, label_id: tag });
      await push(owner(), 'comment.create', { id: note, issue_id: moving, body: 'Removed while away' });
      await push(owner(), 'issue_relation.add', { issue_id: moving, related_issue_id: other, type: 'blocks' });
      await push(owner(), 'issue.set_assignee', { issue_id: moving, assignee_id: inTeam() });
      const [labelRow] = await database.db.select().from(issueLabel).where(eq(issueLabel.issueId, moving));
      const [relation] = await database.db.select().from(issueRelation).where(eq(issueRelation.issueId, moving));
      const [marker] = await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, moving));
      if (!labelRow || !relation || !marker) throw new Error('the rows were not made');
      const before = await syncedInTeam();
      for (const id of [note, labelRow.id, relation.id, marker.id]) expect(before.ids).toContain(id);

      // Away (the move itself unassigns the person, who can't see the target), stripped, and back.
      await push(owner(), 'issue.move', { issue_id: moving, project_id: hidden.id });
      await push(owner(), 'comment.delete', { comment_id: note });
      await push(owner(), 'issue.remove_label', { issue_id: moving, label_id: tag });
      await push(owner(), 'issue_relation.remove', { issue_id: moving, related_issue_id: other, type: 'blocks' });
      // Made and removed out of sight: the person never had it, so its id is never sent.
      const unseen = uuid7();
      await push(owner(), 'comment.create', { id: unseen, issue_id: moving, body: 'Never seen' });
      await push(owner(), 'comment.delete', { comment_id: unseen });
      await push(owner(), 'issue.move', { issue_id: moving, project_id: shown });

      const answer = await pullChanges(inTeam(), before.cursor, before.held);
      expect(ids(answer)).toEqual(
        expect.arrayContaining([
          `upsert issue ${moving}`,
          `delete comment ${note}`,
          `delete issue_label ${labelRow.id}`,
          `delete issue_relation ${relation.id}`,
          `delete assignment_marker ${marker.id}`,
        ]),
      );
      expect(answer.changes.filter((entry) => entry.id === unseen)).toEqual([]);
      expect(JSON.stringify(answer)).not.toContain(hidden.id);
    });

    it('sends the creator a delete for a view shared with a team they left before pulling the share', async () => {
      const team = await createTeam(database.db, { workspaceId: workspaceId() });
      const membership = await createTeamMember(database.db, { teamId: team.id, userId: inTeam() });
      await record('team', team.id);
      await record('team_member', membership.id);
      const view = uuid7();
      await push(inTeam(), 'saved_view.create', {
        id: view,
        name: 'Mine, then shared',
        scope: 'team',
        team_id: team.id,
        filters: {},
        layout: 'list',
      });
      const before = await syncedInTeam();
      expect(before.ids).toContain(view);

      await push(inTeam(), 'saved_view.set_sharing', { saved_view_id: view, team_id: team.id });
      await push(owner(), 'team_member.remove', { team_id: team.id, user_id: inTeam() });

      const answer = await pullChanges(inTeam(), before.cursor, before.held);
      expect(ids(answer)).toContain(`delete saved_view ${view}`);
    });

    it('filters by visibility now, not when the change was written', async () => {
      const opened = await createProject(database.db, { teamId: fixture.team.id, access: 'private' });
      const inside = await createIssue(database.db, { projectId: opened.id, title: 'Behind the door' });
      const before = String(await lastSeq());
      await record('issue', inside.id);
      const held = await heldNow(inTeam());
      expect(ids(await pullChanges(inTeam(), before, held))).toEqual([]);

      // Now visible: the project is new to the client, so it comes as a bootstrap with the issue in its snapshot.
      await database.db.execute(sql`update project set access = 'public' where id = ${opened.id}`);
      const answer = await pullChanges(inTeam(), before, held);
      expect(answer.bootstrap.projects).toEqual([opened.id]);
      expect(ids(answer)).toEqual(expect.arrayContaining([`upsert project ${opened.id}`, `upsert issue ${inside.id}`]));
    });
  });

  let mutations = 0;
  const uuid7 = () => `0193f156-0000-7000-8000-${(++mutations).toString(16).padStart(12, '0')}`;

  /** Pushes one mutation as `userId` through the real endpoint and expects it applied. */
  async function push(userId: string, name: string, args: Record<string, unknown>) {
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({
        protocol_version: 1,
        workspace_id: workspaceId(),
        client_id: uuid7(),
        mutations: [{ mutation_id: uuid7(), name, args }],
      });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.results[0], JSON.stringify(response.body)).toMatchObject({ status: 'applied' });
  }

  /** A person in the fixture's team, and a private project of the team with an issue and a comment. */
  async function privateProjectWith(opts: { member?: string } = {}) {
    const person = await createTeamMember(database.db, { teamId: fixture.team.id });
    const project = await createProject(database.db, { teamId: fixture.team.id, access: 'private' });
    const theIssue = await createIssue(database.db, { projectId: project.id, title: `Private ${project.prefix}` });
    const note = await createComment(database.db, { issueId: theIssue.id, body: `Note in ${project.prefix}` });
    await record('project', project.id);
    await record('issue', theIssue.id);
    await record('comment', note.id);
    if (opts.member) await createProjectMember(database.db, { projectId: project.id, userId: opts.member });
    return { person: person.userId, project, issue: theIssue, comment: note };
  }

  /** Every `(entity, id)` of an answer at most once (sync-protocol.md, step 9). */
  const expectUnique = (answer: { changes: { entity: string; id: string }[] }) => {
    const keys = answer.changes.map(({ entity, id }) => `${entity} ${id}`);
    expect(new Set(keys).size, 'every (entity, id) at most once').toBe(keys.length);
  };

  describe('purge and bootstrap', () => {
    it('purges a project on the next pull of a member who was removed from it', async () => {
      const { person, project, issue: theIssue, comment: note } = await privateProjectWith();
      const membership = await createProjectMember(database.db, { projectId: project.id, userId: person });
      await record('project_member', membership.id);
      const held = await heldNow(person);
      expect(held.projects).toContain(project.id);
      const cursor = String(await lastSeq());

      await push(owner(), 'project_member.remove', { project_id: project.id, user_id: person });

      const answer = await pullChanges(person, cursor, held);
      expect(answer.purge).toEqual({ teams: [], projects: [project.id] });
      expect(answer.bootstrap).toEqual({ workspace: false, teams: [], projects: [] });
      // Nothing from the project but its id in `purge`: the membership's delete isn't visible to them any more.
      const rest = JSON.stringify({ ...answer, purge: undefined });
      for (const marker of [project.id, project.name, theIssue.id, theIssue.title, note.id, note.body, membership.id]) {
        expect(rest).not.toContain(marker);
      }

      // The client dropped it from its held set: the next pull purges nothing.
      const after = await pullChanges(person, answer.cursor, {
        teams: held.teams,
        projects: held.projects.filter((id) => id !== project.id),
      });
      expect(after.purge).toEqual({ teams: [], projects: [] });
      expect(after.changes).toEqual([]);
    });

    it('bootstraps a project for a newly added member: its whole snapshot, each row once', async () => {
      const { person, project, issue: theIssue, comment: note } = await privateProjectWith();
      const tagged = await createIssueLabel(database.db, { issueId: theIssue.id });
      await record('issue_label', tagged.id);
      const held = await heldNow(person);
      expect(held.projects).not.toContain(project.id);
      const cursor = String(await lastSeq());

      // Added as a mutation would: the membership row and its change. Then the issue changes too.
      const membership = await createProjectMember(database.db, { projectId: project.id, userId: person });
      await record('project_member', membership.id);
      await database.db.update(issue).set({ title: 'Renamed inside' }).where(eq(issue.id, theIssue.id));
      await record('issue', theIssue.id);

      const answer = await pullChanges(person, cursor, held);
      expect(answer.purge).toEqual({ teams: [], projects: [] });
      expect(answer.bootstrap).toEqual({ workspace: false, teams: [], projects: [project.id] });
      expectUnique(answer);
      expect(ids(answer)).toEqual(
        expect.arrayContaining([
          `upsert project ${project.id}`,
          `upsert project_member ${membership.id}`,
          `upsert issue ${theIssue.id}`,
          `upsert issue_label ${tagged.id}`,
          `upsert comment ${note.id}`,
        ]),
      );
      expect(answer.changes.find((entry) => entry.id === theIssue.id)).toMatchObject({
        row: { title: 'Renamed inside' },
      });
      // Only the new project: nothing of what they already hold is sent again.
      expect(answer.changes.find((entry) => entry.id === fixture.public.issue.id)).toBeUndefined();
    });

    it('sends the snapshot grouped by entity in the protocol order, each group ascending by id', async () => {
      const answer = await pullChanges(owner(), null);
      const order = (entity: string) => syncEntities.indexOf(entity as SyncEntity);
      const keys = answer.changes.map(({ entity, id }) => [order(entity), id] as const);
      const sorted = [...keys].sort(([a, x], [b, y]) => a - b || (x < y ? -1 : x > y ? 1 : 0));
      expect(keys).toEqual(sorted);
      expectUnique(answer);
    });

    it('on the first sync bootstraps the workspace and every visible scope, and nothing else', async () => {
      const answer = await pullChanges(inTeam(), null);
      expect(answer.purge).toEqual({ teams: [], projects: [] });
      expect(answer.bootstrap.workspace).toBe(true);
      expect(answer.bootstrap.teams).toEqual([fixture.team.id]);
      expect(answer.bootstrap.projects).toContain(fixture.public.project.id);
      expect(answer.bootstrap.projects).not.toContain(fixture.private.project.id);
      expect(ids(answer)).toEqual(
        expect.arrayContaining([
          `upsert workspace ${workspaceId()}`,
          `upsert user ${inTeam()}`,
          `upsert team ${fixture.team.id}`,
          `upsert project ${fixture.public.project.id}`,
          `upsert issue ${fixture.public.issue.id}`,
        ]),
      );
      expect(answer.changes.every((entry) => entry.op === 'upsert')).toBe(true);
      // Every project of the snapshot is one it bootstraps.
      const projects = answer.changes.filter((entry) => entry.entity === 'project').map((entry) => entry.id);
      expect(projects.sort()).toEqual([...answer.bootstrap.projects].sort());
    });

    it('purges a held id that does not exist or belongs to another workspace', async () => {
      const elsewhere = await createProject(database.db, {});
      const missing = '01939000-0000-7000-8000-00000000fff1';
      const held = await heldNow(owner());
      const cursor = String(await lastSeq());
      const answer = await pullChanges(owner(), cursor, {
        teams: [...held.teams, missing, elsewhere.teamId],
        projects: [...held.projects, missing, elsewhere.id],
      });
      expect(answer.purge).toEqual({ teams: [missing, elsewhere.teamId], projects: [missing, elsewhere.id] });
      expect(answer.bootstrap).toEqual({ workspace: false, teams: [], projects: [] });
    });

    it('purges and bootstraps a team with its projects', async () => {
      const other = await createTeam(database.db, { workspaceId: workspaceId() });
      const inside = await createProject(database.db, { teamId: other.id, access: 'public' });
      const person = fixture.viewers.nonMember.actor.userId;
      const held = await heldNow(person);
      const cursor = String(await lastSeq());

      const joined = await createTeamMember(database.db, { teamId: other.id, userId: person });
      await record('team_member', joined.id);
      const gained = await pullChanges(person, cursor, held);
      // The team's projects: its Triage project and the public one.
      const projects = [other.defaultProjectId, inside.id].sort();
      expect(gained.bootstrap).toEqual({ workspace: false, teams: [other.id], projects });
      expect(ids(gained)).toEqual(
        expect.arrayContaining([
          `upsert team ${other.id}`,
          `upsert team_member ${joined.id}`,
          `upsert project ${inside.id}`,
        ]),
      );
      expectUnique(gained);

      const holding = { teams: [...held.teams, other.id], projects: [...held.projects, ...projects] };
      await database.db.transaction(async (tx) => {
        const removed = await tx.delete(teamMember).where(eq(teamMember.id, joined.id)).returning();
        await changes.delete(tx, 'team_member', removed);
      });
      const lost = await pullChanges(person, gained.cursor, holding);
      expect(lost.purge).toEqual({ teams: [other.id], projects });
      expect(lost.bootstrap).toEqual({ workspace: false, teams: [], projects: [] });
    });

    // In a workspace of its own: pruning the log affects every later pull of the workspace.
    it('answers reset to a cursor older than the oldest kept change', async () => {
      const { userId, workspaceId: own } = await createWorkspaceMember(database.db, { role: 'owner' });
      for (let n = 0; n < 3; n += 1) {
        const made = await createLabel(database.db, { workspaceId: own });
        await database.db.transaction((tx) => changes.upsert(tx, 'label', made.id));
      }
      const last = await lastSeq(own);
      await database.db.transaction((tx) => pruneChanges(tx, own, last - 1));

      expect(await pull(userId, String(last - 2), own)).toEqual({ type: 'reset', reason: 'cursor_expired' });
      expect(await pull(userId, '0', own)).toEqual({ type: 'reset', reason: 'cursor_expired' });
      // From the oldest kept cursor the window is whole.
      expect(ids(await pullChanges(userId, String(last - 1), undefined, own))).toHaveLength(1);
      expect(ids(await pullChanges(userId, String(last), undefined, own))).toEqual([]);
      // A first sync needs no log.
      expect((await pull(userId, null, own)).type).toBe('changes');
    });
  });

  describe('references of a lost project', () => {
    /** An issue moved from `from` into the fixture's public project: its old alias and the move's refs name `from`. */
    async function movedOutOf(from: string) {
      const moved = await createIssue(database.db, { projectId: from, title: 'Moved to the open' });
      await record('issue', moved.id);
      await push(owner(), 'issue.move', { issue_id: moved.id, project_id: fixture.public.project.id });
      const aliases = await database.db.select().from(issueAlias).where(eq(issueAlias.issueId, moved.id));
      const oldAlias = aliases.find((alias) => alias.projectId === from);
      if (!oldAlias) throw new Error('the move kept the old alias');
      return { moved, oldAlias };
    }

    const naming = (answer: PullResponse, projectId: string) =>
      answer.type === 'changes'
        ? answer.changes.filter((entry) => entry.op === 'upsert' && JSON.stringify(entry.row).includes(projectId))
        : [];

    it('keeps the Activity entry of a lost project redacted: no alias or reference that names it', async () => {
      const { person, project } = await privateProjectWith();
      const membership = await createProjectMember(database.db, { projectId: project.id, userId: person });
      await record('project_member', membership.id);
      const { moved, oldAlias } = await movedOutOf(project.id);

      // While a member, the moved issue in the public project names the private one.
      const before = await pullChanges(person, null);
      expect(ids(before)).toContain(`upsert issue_alias ${oldAlias.id}`);
      expect(before.changes.some((entry) => entry.entity === 'activity_event_ref')).toBe(true);
      const held = { teams: before.bootstrap.teams, projects: before.bootstrap.projects };

      await push(owner(), 'project_member.remove', { project_id: project.id, user_id: person });
      await push(owner(), 'issue.set_status', { issue_id: moved.id, status: 'done' });

      // The purge takes the references along on the client; nothing sent re-adds one.
      const after = await pullChanges(person, before.cursor, held);
      expect(after.purge.projects).toEqual([project.id]);
      expect(ids(after)).toContain(`upsert issue ${moved.id}`);
      expect(naming({ ...after, purge: { teams: [], projects: [] } }, project.id)).toEqual([]);
      expect(JSON.stringify(after.changes)).not.toContain(project.id);

      // Starting over: the issue and its Activity, the move entry included, without the references.
      const fresh = await pullChanges(person, null);
      expect(ids(fresh)).toContain(`upsert issue ${moved.id}`);
      expect(
        fresh.changes.some(
          (entry) =>
            entry.entity === 'activity_event' &&
            entry.op === 'upsert' &&
            entry.row.kind === 'moved' &&
            entry.row.issue_id === moved.id,
        ),
      ).toBe(true);
      expect(JSON.stringify(fresh)).not.toContain(project.id);
      expect(ids(fresh)).not.toContain(`upsert issue_alias ${oldAlias.id}`);
    });

    it('re-sends the references with the snapshot of a project the person gains', async () => {
      const { person, project } = await privateProjectWith();
      const { oldAlias } = await movedOutOf(project.id);
      const held = await heldNow(person);
      const cursor = String(await lastSeq());
      expect(JSON.stringify(await pullChanges(person, null))).not.toContain(project.id);

      const membership = await createProjectMember(database.db, { projectId: project.id, userId: person });
      await record('project_member', membership.id);
      const answer = await pullChanges(person, cursor, held);
      expect(answer.bootstrap.projects).toEqual([project.id]);
      expect(ids(answer)).toContain(`upsert issue_alias ${oldAlias.id}`);
      const refs = answer.changes.filter((entry) => entry.entity === 'activity_event_ref');
      expect(refs.length).toBeGreaterThan(0);
      expectUnique(answer);
    });

    it('never sends a non-member an alias or Activity reference that names a private project (leak test)', async () => {
      await movedOutOf(fixture.private.project.id);
      // The first sync, and an up-to-date client pulling the whole log.
      await expectNoLeak(fixture, (viewer) => send(viewer.actor.userId, pullBody(null, viewer.actor.workspaceId)));
      await expectNoLeak(fixture, async (viewer) => {
        const { userId, workspaceId: at } = viewer.actor;
        return send(userId, pullBody('0', at, await heldNow(userId, at)));
      });
    });
  });

  describe('one snapshot', () => {
    it('reads visibility, rows and the cursor in one repeatable-read transaction, even with a write in between', async () => {
      const target = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Before' });
      const before = String(await lastSeq());
      await record('issue', target.id);
      const cursorThen = String(await lastSeq());

      // Forced interleaving: after the pull has read its cursor, another transaction changes the row, logs it and
      // commits, before the pull reads the changes and rows.
      const service = app.get(PullService);
      const internals = service as unknown as { incrementalChanges: (...args: unknown[]) => Promise<unknown> };
      const original = internals.incrementalChanges.bind(service);
      vi.spyOn(internals, 'incrementalChanges').mockImplementationOnce(async (...args: unknown[]) => {
        await database.db.update(issue).set({ title: 'After' }).where(eq(issue.id, target.id));
        await record('issue', target.id);
        return original(...args);
      });

      const answer = await pullChanges(owner(), before);
      expect(answer.cursor).toBe(cursorThen);
      expect(answer.changes).toEqual([
        expect.objectContaining({ id: target.id, row: expect.objectContaining({ title: 'Before' }) }),
      ]);

      // The next pull, from that cursor, gets the write.
      const next = await pullChanges(owner(), answer.cursor);
      expect(next.cursor).toBe(String(await lastSeq()));
      expect(next.changes).toEqual([
        expect.objectContaining({ id: target.id, row: expect.objectContaining({ title: 'After' }) }),
      ]);
    });

    it('reads the snapshot of a first sync in the same transaction as its cursor and visibility', async () => {
      const service = app.get(PullService);
      const internals = service as unknown as { snapshotBatches: (...args: unknown[]) => AsyncGenerator<unknown> };
      const original = internals.snapshotBatches.bind(service);
      let late = '';
      vi.spyOn(internals, 'snapshotBatches').mockImplementationOnce(async function* (...args: unknown[]) {
        const written = await createIssue(database.db, { projectId: fixture.public.project.id, title: 'Too late' });
        await record('issue', written.id);
        late = written.id;
        yield* original(...args);
      });

      const answer = await pullChanges(owner(), null);
      expect(late).not.toBe('');
      expect(ids(answer)).not.toContain(`upsert issue ${late}`);
      // The next pull from that cursor gets it.
      const next = await pullChanges(owner(), answer.cursor);
      expect(ids(next)).toContain(`upsert issue ${late}`);
    });
  });

  describe('every request', () => {
    it('answers upgrade_required to an old protocol version and 503 to a newer one', async () => {
      const old = await send(owner(), { ...pullBody('0'), protocol_version: 0, unknown: 'ignored' });
      expect(old.status).toBe(200);
      expect(old.body).toEqual({ type: 'upgrade_required', min_protocol_version: 1 });
      expect((await send(owner(), { ...pullBody('0'), protocol_version: 2 })).status).toBe(503);
    });

    it('answers 401 without a session and 400 to a body that is not a pull request', async () => {
      expect((await send(null, pullBody('0'))).status).toBe(401);
      const extra = await send(owner(), { ...pullBody('0'), extra: true });
      expect(extra.status).toBe(400);
      expect(apiErrorSchema.parse(extra.body).code).toBe('validation_failed');
      const heldWithoutCursor = await send(owner(), {
        ...pullBody(null),
        held: { teams: [], projects: [fixture.public.project.id] },
      });
      expect(heldWithoutCursor.status).toBe(400);
    });

    it('is in the OpenAPI contract with its request and response', () => {
      const operation = openApiDocument(app).paths['/api/sync/pull']?.post;
      expect(operation?.requestBody).toMatchObject({
        content: { 'application/json': { schema: { $ref: '#/components/schemas/SyncPullRequest' } } },
      });
      expect(operation?.responses['200']).toMatchObject({
        content: { 'application/json': { schema: { $ref: '#/components/schemas/SyncPullResponse' } } },
      });
    });
  });
});
