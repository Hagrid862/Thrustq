import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type MutationEnvelope,
  type MutationResultEntry,
  type PullResponse,
  pullResponseSchema,
  pushResponseSchema,
  type SyncEntity,
  type SyncRow,
} from '@thrustq/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import type { Transaction } from '../../database/database.js';
import {
  activityEvent,
  activityEventRef,
  assignmentMarker,
  change,
  issue,
  issueAlias,
  project,
  workspaceCounter,
} from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import {
  createComment,
  createIssue,
  createProject,
  createTeam,
  createTeamMember,
  createWorkspaceMember,
} from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';
import { changes } from '../change-writer.js';

// `issue.move` (#113) through the real endpoints: the acceptance criteria as a client sees them (what the next pull
// brings and takes away, for the people who see the issue's project, one of the two projects, or neither), the new ID
// and the aliases, the permissions on both projects, the Activity of the issue and its parent, the atomicity of the
// move and its races with the other changes that touch the same rows. The basics (number, alias, refs, D9, archived,
// opposite moves) are in `mutations.spec.ts`; the races with `project.set_access` are in `project-access.spec.ts`.

let counter = 0;
const uuid7 = () => `0193f700-0000-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;

type Changes = Extract<PullResponse, { type: 'changes' }>;

/** What a client holds after a pull: the cursor to send next and the scopes it holds. */
interface Held {
  readonly cursor: string;
  readonly held: { teams: string[]; projects: string[] };
}

describe.runIf(hasTestDatabase)('issue.move', () => {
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
  });

  afterAll(() => app?.close());

  const workspaceId = () => fixture.workspace.id;
  const owner = () => fixture.viewers.owner.actor.userId;
  /** In the team, not in the private project: sees the public project only. */
  const teamMember = () => fixture.viewers.teamMember.actor.userId;
  /** Sees the public and the private project. */
  const projectMember = () => fixture.viewers.projectMember.actor.userId;
  const nonMember = () => fixture.viewers.nonMember.actor.userId;
  const publicProject = () => fixture.public.project;
  const privateProject = () => fixture.private.project;

  /** Pushes one mutation, from a client of its own, and returns its result. */
  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const mutation: MutationEnvelope = { mutation_id: uuid7(), name, args };
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), client_id: uuid7(), mutations: [mutation] })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected one result');
    return parsed.results[0];
  };
  const move = (userId: string, issueId: string, projectId: string) =>
    run(userId, 'issue.move', { issue_id: issueId, project_id: projectId });

  /** An issue made by `issue.create`, so its changes are in the log. Returns its id and number. */
  const create = async (projectId: string, title = `Moving ${uuid7()}`) => {
    const id = uuid7();
    const result = await run(owner(), 'issue.create', { id, project_id: projectId, title });
    if (result.status !== 'applied') throw new Error(`issue.create ${JSON.stringify(result)}`);
    return { id, title, number: Number(result.result.number) };
  };
  /** A comment, with its change as `comment.create` will write it. */
  const comment = async (issueId: string, body: string) => {
    const row = await createComment(database.db, { issueId, body });
    await database.db.transaction(async (tx) => {
      await changes.upsert(tx, 'comment', row.id);
      const events = await tx
        .select({ id: activityEvent.id })
        .from(activityEvent)
        .where(eq(activityEvent.commentId, row.id));
      await changes.upsert(
        tx,
        'activity_event',
        events.map((event) => event.id),
      );
    });
    return row;
  };

  const pullAs = async (userId: string, cursor: string | null, held: Held['held']): Promise<Changes> => {
    const response = await request(app.getHttpServer())
      .post('/api/sync/pull')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: workspaceId(), cursor, held });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const answer = pullResponseSchema.parse(response.body);
    if (answer.type !== 'changes') throw new Error(`expected changes, got ${JSON.stringify(answer)}`);
    return answer;
  };
  /** A first sync: what a client that opens the app now holds. */
  const firstSync = async (userId: string): Promise<{ state: Held; answer: Changes }> => {
    const answer = await pullAs(userId, null, { teams: [], projects: [] });
    return {
      state: { cursor: answer.cursor, held: { teams: answer.bootstrap.teams, projects: answer.bootstrap.projects } },
      answer,
    };
  };
  /** The next pull of a client that is up to date as of `state`. */
  const pullSince = (userId: string, state: Held) => pullAs(userId, state.cursor, state.held);

  const keyOf = (entry: { entity: string; op: string; id: string }) => `${entry.op} ${entry.entity} ${entry.id}`;
  const rowsOf = <E extends SyncEntity>(answer: Changes, entity: E) =>
    answer.changes.flatMap((entry) =>
      entry.entity === entity && entry.op === 'upsert' ? [entry.row as SyncRow<E>] : [],
    );
  /** Strings that would show the project to someone who can't see it. */
  const namesOf = (target: { id: string; name: string; prefix: string }) => [target.id, target.name, target.prefix];
  const expectNone = (answer: Changes | PullResponse, strings: readonly string[]) => {
    const text = JSON.stringify(answer);
    for (const value of strings) expect(text, value).not.toContain(value);
  };

  const issueRow = async (id: string) => (await database.db.select().from(issue).where(eq(issue.id, id)))[0];
  const aliasesOf = async (issueId: string) =>
    (await database.db.select().from(issueAlias).where(eq(issueAlias.issueId, issueId))).map(
      (row) => `${row.projectId}:${row.number}`,
    );
  const eventsOf = (issueId: string, kind: typeof activityEvent.$inferSelect.kind) =>
    database.db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, kind)))
      .orderBy(asc(activityEvent.createdAt));
  const refsOf = (eventId: string) =>
    database.db.select().from(activityEventRef).where(eq(activityEventRef.activityEventId, eventId));
  const nextNumberOf = async (projectId: string) =>
    (await database.db.select().from(project).where(eq(project.id, projectId)))[0]?.nextIssueNumber;
  const changeCount = async () =>
    (await database.db.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId())))[0]
      ?.lastSeq;

  /** As in `mutations.spec.ts`: holds the rows `lock` takes while the pushes start one by one, each waiting. */
  const whileLocked = async (
    lock: (tx: Transaction) => PromiseLike<unknown>,
    ...pushes: (() => Promise<MutationResultEntry>)[]
  ) => {
    const running: Promise<MutationResultEntry>[] = [];
    await database.db.transaction(async (tx) => {
      await lock(tx);
      for (const push of pushes) {
        running.push(push());
        await expect
          .poll(async () => {
            const { rows } = await database.db.execute(
              sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
            );
            return rows.length;
          })
          .toBe(running.length);
      }
    });
    return Promise.all(running);
  };
  /** The change counter: the first push stops after its writes, just before its commit. */
  const holdCounter = (tx: Transaction) =>
    tx.select().from(workspaceCounter).where(eq(workspaceCounter.workspaceId, workspaceId())).for('update');

  // A change takes its scope from the rows as they are once the counter is locked, so a mutation that runs beside a
  // move, and shares no row lock with it, can't write the old scope after it. `pullSince` fails on a `reset`.
  describe('a change written beside a move', () => {
    it('leaves the pull consistent when "mark all as seen" runs while the issue moves', async () => {
      const moving = await create(publicProject().id);
      await run(owner(), 'issue.set_assignee', { issue_id: moving.id, assignee_id: projectMember() });
      const { state } = await firstSync(projectMember());

      const results = await whileLocked(
        holdCounter,
        () => move(owner(), moving.id, privateProject().id),
        () => run(projectMember(), 'assignment.mark_all_seen', {}),
      );

      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      const answer = await pullSince(projectMember(), state);
      expect(rowsOf(answer, 'assignment_marker').map((row) => row.issue_id)).toContain(moving.id);
    });

    it('leaves the pull consistent when both issues of a relation move at once', async () => {
      const first = await create(publicProject().id);
      const second = await create(privateProject().id);
      await run(owner(), 'issue_relation.add', { issue_id: first.id, related_issue_id: second.id, type: 'blocks' });
      const { state } = await firstSync(owner());

      const results = await whileLocked(
        holdCounter,
        () => move(owner(), first.id, privateProject().id),
        () => move(owner(), second.id, publicProject().id),
      );

      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      const answer = await pullSince(owner(), state);
      expect(rowsOf(answer, 'issue_relation')).toContainEqual(
        expect.objectContaining({ issue_id: first.id, related_issue_id: second.id }),
      );
    });
  });

  describe('an issue with very many rows under it', () => {
    // More `change` rows than one statement can insert: each takes 9 of Postgres' 65,535 bind parameters.
    const COMMENTS = 10_000;

    it('moves with 10,000 comments, the changes with consecutive seq, and the next pull brings them', {
      timeout: 120_000,
    }, async () => {
      const moving = await create(publicProject().id);
      await database.db.execute(sql`
        with made as (
          insert into comment (issue_id, author_id, body)
          select ${moving.id}, ${owner()}, 'Comment ' || n from generate_series(1, ${COMMENTS}::int) as n
          returning id, issue_id, author_id
        )
        insert into activity_event (issue_id, actor_id, kind, data, comment_id)
        select issue_id, author_id, 'comment_created', '{}'::jsonb, id from made`);
      const { state } = await firstSync(projectMember());
      const before = await changeCount();
      if (before === undefined) throw new Error('no counter');

      expect(await move(owner(), moving.id, privateProject().id)).toMatchObject({ status: 'applied' });

      const after = await changeCount();
      const { rows } = await database.db.execute(sql`
        select count(*)::int as n, min(seq)::int as first, max(seq)::int as last,
          count(*) filter (where entity = 'comment')::int as comments
        from change where workspace_id = ${workspaceId()} and seq > ${before}`);
      expect(rows[0]).toEqual({ n: Number(after) - before, first: before + 1, last: after, comments: COMMENTS });
      const answer = await pullSince(projectMember(), state);
      expect(rowsOf(answer, 'comment')).toHaveLength(COMMENTS);
    });
  });

  describe('what the next pull brings (acceptance criteria)', () => {
    it('keeps every old ID for the people who see the issue and the project it names, and Not found for the rest', async () => {
      const moving = await create(publicProject().id);
      const note = await comment(moving.id, 'A note that follows the issue');
      const insider = await firstSync(projectMember());
      const outsider = await firstSync(teamMember());
      // Both hold the issue under its first ID.
      expect(rowsOf(outsider.answer, 'issue_alias').map((row) => row.issue_id)).toContain(moving.id);

      const result = await move(owner(), moving.id, privateProject().id);
      expect(result).toMatchObject({ status: 'applied' });
      const newNumber = result.status === 'applied' ? Number(result.result.number) : 0;

      // Sees the issue's new project and the old one: the issue under its new number and both IDs resolve to it.
      const seen = await pullSince(projectMember(), insider.state);
      expect(rowsOf(seen, 'issue')).toMatchObject([
        { id: moving.id, project_id: privateProject().id, number: newNumber },
      ]);
      const aliasRows = rowsOf(seen, 'issue_alias').filter((row) => row.issue_id === moving.id);
      expect(aliasRows.map((row) => `${row.project_id}:${row.number}`).sort()).toEqual(
        [`${publicProject().id}:${moving.number}`, `${privateProject().id}:${newNumber}`].sort(),
      );
      expect(rowsOf(seen, 'comment')).toMatchObject([{ id: note.id, issue_id: moving.id }]);

      // Sees only the old project: the issue is deleted, and the client takes its comment, Activity and IDs along
      // (a delete of an issue cascades). Nothing is upserted, and nothing names the new project.
      const lost = await pullSince(teamMember(), outsider.state);
      expect(lost.changes.map(keyOf)).toEqual([`delete issue ${moving.id}`]);
      expect(lost.purge).toEqual({ teams: [], projects: [] });
      expectNone(lost, [...namesOf(privateProject()), 'A note that follows the issue']);

      // Starting over, the old ID is Not found for them: no issue, no alias, nothing that names either ID.
      const fresh = await firstSync(teamMember());
      expectNone(fresh.answer, [moving.id, note.id, ...namesOf(privateProject())]);
      // Nor does the whole log bring it back: no row of it, only the delete that keeps a copy that held it clean.
      const everything = await pullAs(teamMember(), '0', fresh.state.held);
      expect(everything.changes.filter((entry) => entry.op === 'upsert' && entry.id === moving.id)).toEqual([]);
      expectNone(everything, namesOf(privateProject()));
    });

    it('reads "Moved from another project" when the viewer cannot see the source: the entry without its from reference', async () => {
      const moving = await create(privateProject().id);
      const insider = await firstSync(projectMember());
      const outsider = await firstSync(teamMember());
      expectNone(outsider.answer, [moving.id]);

      expect(await move(owner(), moving.id, publicProject().id)).toMatchObject({ status: 'applied' });

      // The issue comes to the team member as an issue of the public project, with its `moved` entry.
      const seen = await pullSince(teamMember(), outsider.state);
      expect(rowsOf(seen, 'issue')).toMatchObject([{ id: moving.id, project_id: publicProject().id }]);
      const [moved] = rowsOf(seen, 'activity_event').filter((row) => row.kind === 'moved');
      expect(moved).toMatchObject({ issue_id: moving.id, data: {} });
      // Only the target is named: the entry has no source to show, so the UI says "Moved from another project".
      expect(rowsOf(seen, 'activity_event_ref').map((row) => row.side)).toEqual(['to']);
      expect(rowsOf(seen, 'activity_event_ref')).toMatchObject([
        { activity_event_id: moved?.id, project_id: publicProject().id },
      ]);
      // Neither the old alias nor anything else names the source project.
      expect(rowsOf(seen, 'issue_alias').map((row) => row.project_id)).toEqual([publicProject().id]);
      expectNone(seen, namesOf(privateProject()));

      // The same through a first sync, which is what a client that opens the app later gets.
      const fresh = await firstSync(teamMember());
      expect(rowsOf(fresh.answer, 'activity_event_ref').filter((row) => row.activity_event_id === moved?.id)).toEqual(
        rowsOf(seen, 'activity_event_ref'),
      );
      expectNone(fresh.answer, namesOf(privateProject()));

      // Someone who sees both projects reads both sides and holds the old ID.
      const both = await pullSince(projectMember(), insider.state);
      expect(
        rowsOf(both, 'activity_event_ref')
          .map((row) => row.side)
          .sort(),
      ).toEqual(['from', 'to']);
      expect(rowsOf(both, 'issue_alias').map((row) => row.project_id)).toContain(privateProject().id);
    });

    it('purges the issue on the next pull of everyone who loses sight of it, and only of them', async () => {
      const moving = await create(publicProject().id);
      await comment(moving.id, 'Seen by the team only');
      const holders = [owner(), teamMember(), projectMember()];
      const states = new Map<string, Held>();
      for (const userId of holders) states.set(userId, (await firstSync(userId)).state);

      await move(owner(), moving.id, privateProject().id);

      for (const userId of holders) {
        const answer = await pullSince(userId, states.get(userId) as Held);
        const keys = answer.changes.map(keyOf);
        if (userId === teamMember()) {
          // The issue is deleted, and the client takes everything under it along. No row of it is sent.
          expect(keys).toEqual([`delete issue ${moving.id}`]);
        } else {
          expect(keys).toContain(`upsert issue ${moving.id}`);
          expect(keys).not.toContain(`delete issue ${moving.id}`);
        }
      }
    });

    it('does not bring the issue back to someone who cannot see its new project, whatever they ask for', async () => {
      const moving = await create(privateProject().id);
      await move(owner(), moving.id, publicProject().id);
      await move(owner(), moving.id, privateProject().id);

      const { state, answer } = await firstSync(teamMember());
      expectNone(answer, [moving.id, ...namesOf(privateProject())]);
      const log = await pullAs(teamMember(), '0', state.held);
      expect(log.changes.filter((entry) => entry.op === 'upsert' && entry.id === moving.id)).toEqual([]);
      expectNone(log, namesOf(privateProject()));
      // A person with no access to the workspace's projects, and one who isn't a member, get nothing either.
      expectNone((await firstSync(nonMember())).answer, [moving.id, ...namesOf(privateProject())]);
      await request(app.getHttpServer())
        .post('/api/sync/pull')
        .set(TEST_USER_HEADER, fixture.viewers.removedMember.actor.userId)
        .send({ protocol_version: 1, workspace_id: workspaceId(), cursor: null, held: { teams: [], projects: [] } })
        .expect(404);
    });
  });

  describe('the new ID', () => {
    it('is a new number each time, also back in the project it came from; every old ID stays', async () => {
      const projectA = await createProject(database.db, { teamId: fixture.team.id });
      const projectB = await createProject(database.db, { teamId: fixture.team.id });
      const moving = await createIssue(database.db, { projectId: projectA.id });
      const first = moving.number;

      await move(owner(), moving.id, projectB.id);
      const inB = (await issueRow(moving.id))?.number ?? 0;
      await move(owner(), moving.id, projectA.id);
      const backInA = (await issueRow(moving.id))?.number ?? 0;

      expect(backInA).not.toBe(first);
      expect(await issueRow(moving.id)).toMatchObject({ projectId: projectA.id, number: backInA });
      expect((await aliasesOf(moving.id)).sort()).toEqual(
        [`${projectA.id}:${first}`, `${projectB.id}:${inB}`, `${projectA.id}:${backInA}`].sort(),
      );
      // A later issue of A takes the next number: the numbers the moves gave away are not given again.
      const later = await createIssue(database.db, { projectId: projectA.id });
      expect(later.number).toBeGreaterThan(backInA);
    });

    it('is the next number of the target for each of two issues, and the target does not skip one', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      const [one, two] = [await create(publicProject().id), await create(publicProject().id)];
      const before = await nextNumberOf(target.id);

      const first = await move(owner(), one.id, target.id);
      const second = await move(owner(), two.id, target.id);

      expect(first).toMatchObject({ result: { number: before } });
      expect(second).toMatchObject({ result: { number: (before ?? 0) + 1 } });
      expect(await nextNumberOf(target.id)).toBe((before ?? 0) + 2);
    });

    it('keeps comments, labels, status and the other fields, and gives the issue a changed row to pull', async () => {
      const moving = await createIssue(database.db, {
        projectId: publicProject().id,
        title: 'Keeps everything',
        status: 'in_progress',
        priority: 'high',
        description: 'The text',
      });
      const note = await comment(moving.id, 'Stays');
      await move(owner(), moving.id, privateProject().id);
      expect(await issueRow(moving.id)).toMatchObject({
        title: 'Keeps everything',
        status: 'in_progress',
        priority: 'high',
        description: 'The text',
        projectId: privateProject().id,
      });
      const [kept] = await database.db.select().from(change).where(eq(change.entityId, note.id));
      expect(kept).toBeDefined();
    });
  });

  describe('sub-issues (F14)', () => {
    it('writes parent_changed for the moved issue that had a parent, as for its sub-issues', async () => {
      const parent = await createIssue(database.db, { projectId: publicProject().id });
      const child = await createIssue(database.db, { parentId: parent.id });

      expect(await move(owner(), child.id, privateProject().id)).toMatchObject({ status: 'applied' });

      expect(await issueRow(child.id)).toMatchObject({ parentId: null, projectId: privateProject().id });
      const [lostParent] = await eventsOf(child.id, 'parent_changed');
      expect(lostParent).toMatchObject({ actorId: owner(), data: { from: parent.id, to: null } });
      // Its pull carries the entry with the rest of the Activity of the issue.
      const entries = await database.db
        .select()
        .from(change)
        .where(eq(change.entityId, lostParent?.id ?? ''));
      expect(entries.map(({ op, projectId }) => ({ op, projectId }))).toEqual([
        { op: 'upsert', projectId: privateProject().id },
      ]);
      // The old parent is untouched: no change to its row, no entry.
      expect(await eventsOf(parent.id, 'parent_changed')).toHaveLength(0);
      expect((await issueRow(parent.id))?.projectId).toBe(publicProject().id);
    });

    it('writes no parent_changed for an issue without a parent, and keeps the sub-issues where they are', async () => {
      const parent = await createIssue(database.db, { projectId: publicProject().id });
      const child = await createIssue(database.db, { parentId: parent.id });
      await move(owner(), parent.id, privateProject().id);
      expect(await eventsOf(parent.id, 'parent_changed')).toHaveLength(0);
      expect(await eventsOf(child.id, 'parent_changed')).toHaveLength(1);
      expect(await issueRow(child.id)).toMatchObject({ projectId: publicProject().id, parentId: null });
    });
  });

  describe('permissions on both projects', () => {
    it('needs the issue and the target visible: not_found for either, whichever the other is', async () => {
      const inPublic = await createIssue(database.db, { projectId: publicProject().id });
      const inPrivate = await createIssue(database.db, { projectId: privateProject().id });
      // Sees the issue, not the target.
      expect(await move(teamMember(), inPublic.id, privateProject().id)).toMatchObject({ code: 'not_found' });
      // Sees the target, not the issue.
      expect(await move(teamMember(), inPrivate.id, publicProject().id)).toMatchObject({ code: 'not_found' });
      // Sees neither.
      expect(await move(nonMember(), inPublic.id, privateProject().id)).toMatchObject({ code: 'not_found' });
      expect(await move(nonMember(), inPrivate.id, publicProject().id)).toMatchObject({ code: 'not_found' });
      expect((await issueRow(inPublic.id))?.projectId).toBe(publicProject().id);
      expect((await issueRow(inPrivate.id))?.projectId).toBe(privateProject().id);
      expect(await aliasesOf(inPublic.id)).toHaveLength(1);
    });

    it('answers a project of another workspace like one that does not exist', async () => {
      const foreign = await createProject(database.db);
      const inPublic = await createIssue(database.db, { projectId: publicProject().id });
      expect(await move(owner(), inPublic.id, foreign.id)).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await move(owner(), inPublic.id, uuid7())).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect((await issueRow(inPublic.id))?.projectId).toBe(publicProject().id);
    });

    it('works across teams for someone who sees both (D23), and not for someone who sees only one', async () => {
      const other = await createTeam(database.db, { workspaceId: workspaceId() });
      const elsewhere = await createProject(database.db, { teamId: other.id });
      const inPublic = await createIssue(database.db, { projectId: publicProject().id });

      // In the first team only: the other team's public project is not theirs to see.
      expect(await move(teamMember(), inPublic.id, elsewhere.id)).toMatchObject({ code: 'not_found' });

      const both = await createWorkspaceMember(database.db, { workspaceId: workspaceId() });
      await createTeamMember(database.db, { teamId: fixture.team.id, userId: both.userId });
      await createTeamMember(database.db, { teamId: other.id, userId: both.userId });
      const result = await move(both.userId, inPublic.id, elsewhere.id);
      expect(result).toMatchObject({ status: 'applied' });
      expect(await issueRow(inPublic.id)).toMatchObject({ projectId: elsewhere.id });
    });

    it('leaves the status names of the team behind, in the history every copy holds (#714)', async () => {
      const other = await createTeam(database.db, { workspaceId: workspaceId() });
      const elsewhere = await createProject(database.db, { teamId: other.id });
      const moving = await create(publicProject().id);
      const qa = uuid7();
      const added = await run(owner(), 'team_status.create', {
        id: qa,
        team_id: fixture.team.id,
        category: 'in_progress',
        name: 'zq-private stage',
      });
      expect(added).toMatchObject({ status: 'applied' });
      await run(owner(), 'issue.set_status', { issue_id: moving.id, status: 'in_progress', status_id: qa });
      expect((await eventsOf(moving.id, 'status_changed'))[0]?.data).toMatchObject({ to_name: 'zq-private stage' });
      const { state } = await firstSync(owner());

      expect(await move(owner(), moving.id, elsewhere.id)).toMatchObject({ status: 'applied' });

      const [event] = await eventsOf(moving.id, 'status_changed');
      expect(event?.data).toEqual({ from: 'backlog', to: 'in_progress' });
      const next = await pullSince(owner(), state);
      expect(rowsOf(next, 'activity_event').map((row) => row.id)).toContain(event?.id);
      expectNone(next, ['zq-private stage']);
    });

    it('unassigns an assignee of the first team who cannot see the other (D9), and keeps one who can', async () => {
      const other = await createTeam(database.db, { workspaceId: workspaceId() });
      const elsewhere = await createProject(database.db, { teamId: other.id });
      const stays = await createIssue(database.db, { projectId: publicProject().id, assigneeId: owner() });
      const loses = await createIssue(database.db, { projectId: publicProject().id, assigneeId: teamMember() });

      await move(owner(), stays.id, elsewhere.id);
      await move(owner(), loses.id, elsewhere.id);

      expect((await issueRow(stays.id))?.assigneeId).toBe(owner());
      expect((await issueRow(loses.id))?.assigneeId).toBeNull();
      expect(await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, loses.id))).toEqual(
        [],
      );
      const [event] = await eventsOf(loses.id, 'assignee_changed');
      expect(event).toMatchObject({ data: { from: teamMember(), to: null, reason: 'lost_access' } });
    });
  });

  describe('atomic', () => {
    it('writes all of it or nothing: a failure after the first writes leaves no number, alias, entry or change', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      const moving = await createIssue(database.db, { projectId: publicProject().id, assigneeId: owner() });
      const numberBefore = await nextNumberOf(target.id);
      const seqBefore = await changeCount();

      // A trigger that fails the last write of the move for this target.
      const fn = `fail_move_${target.id.replaceAll('-', '')}`;
      await database.db.execute(
        sql.raw(`
          create function ${fn}() returns trigger language plpgsql as $$
          begin
            if new.project_id = '${target.id}' then raise exception 'forced failure of the move'; end if;
            return new;
          end $$;
          create trigger ${fn} before insert on activity_event_ref for each row execute function ${fn}();
        `),
      );
      try {
        expect(await move(owner(), moving.id, target.id)).toMatchObject({ status: 'error', code: 'internal_error' });
      } finally {
        await database.db.execute(sql.raw(`drop trigger ${fn} on activity_event_ref; drop function ${fn}();`));
      }

      expect(await issueRow(moving.id)).toMatchObject({ projectId: publicProject().id, number: moving.number });
      expect(await nextNumberOf(target.id)).toBe(numberBefore);
      expect(await aliasesOf(moving.id)).toEqual([`${publicProject().id}:${moving.number}`]);
      expect(await eventsOf(moving.id, 'moved')).toHaveLength(0);
      expect(await eventsOf(moving.id, 'assignee_changed')).toHaveLength(0);
      expect((await issueRow(moving.id))?.assigneeId).toBe(owner());
      expect(await changeCount()).toBe(seqBefore);

      // Sent again, the move takes the number the failure didn't take.
      expect(await move(owner(), moving.id, target.id)).toMatchObject({
        status: 'applied',
        result: { number: numberBefore },
      });
    });

    it('takes no number for a rejected move', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      const moving = await createIssue(database.db, { projectId: publicProject().id });
      const before = await nextNumberOf(target.id);
      expect(await move(teamMember(), moving.id, privateProject().id)).toMatchObject({ code: 'not_found' });
      await database.db.update(project).set({ archivedAt: new Date() }).where(eq(project.id, target.id));
      expect(await move(owner(), moving.id, target.id)).toMatchObject({ code: 'archived' });
      expect(await nextNumberOf(target.id)).toBe(before);
    });

    it('answers a sent-again move with its first result, and writes it once', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      const moving = await createIssue(database.db, { projectId: publicProject().id });
      const envelope: MutationEnvelope = {
        mutation_id: uuid7(),
        name: 'issue.move',
        args: { issue_id: moving.id, project_id: target.id },
      };
      const body = { protocol_version: 1, workspace_id: workspaceId(), client_id: uuid7(), mutations: [envelope] };
      const send = () =>
        request(app.getHttpServer()).post('/api/sync/push').set(TEST_USER_HEADER, owner()).send(body).expect(200);
      const [one, two] = await Promise.all([send(), send()]);
      expect(one.body).toEqual(two.body);
      expect(await aliasesOf(moving.id)).toHaveLength(2);
      expect(await eventsOf(moving.id, 'moved')).toHaveLength(1);
    });
  });

  describe('races', () => {
    // Forced, not left to timing: the change counter is held, so the first push stops just before its commit.
    /** An issue of the public project, and the private project that its assignee, the team member, can't see. */
    const assignable = () => createIssue(database.db, { projectId: publicProject().id });

    it('does not leave an assignee who cannot see the new project: the assignment first, then the move (D9)', async () => {
      const moving = await assignable();
      const results = await whileLocked(
        holdCounter,
        () => run(owner(), 'issue.set_assignee', { issue_id: moving.id, assignee_id: teamMember() }),
        () => move(owner(), moving.id, privateProject().id),
      );
      expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
      expect(await issueRow(moving.id)).toMatchObject({ projectId: privateProject().id, assigneeId: null });
      expect(await database.db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, moving.id))).toEqual(
        [],
      );
      const events = await eventsOf(moving.id, 'assignee_changed');
      expect(events.map((event) => event.data)).toEqual([
        { from: null, to: teamMember(), reason: null },
        { from: teamMember(), to: null, reason: 'lost_access' },
      ]);
    });

    it('does not assign someone who cannot see the new project: the move first, then the assignment (D9)', async () => {
      const moving = await assignable();
      const results = await whileLocked(
        holdCounter,
        () => move(owner(), moving.id, privateProject().id),
        () => run(owner(), 'issue.set_assignee', { issue_id: moving.id, assignee_id: teamMember() }),
      );
      expect(results[0]).toMatchObject({ status: 'applied' });
      // The project it is in now is the one the assignee has to see.
      expect(results[1]).toMatchObject({ status: 'rejected', code: 'assignee_no_access' });
      expect(await issueRow(moving.id)).toMatchObject({ projectId: privateProject().id, assigneeId: null });
      expect(await eventsOf(moving.id, 'assignee_changed')).toHaveLength(0);
    });

    it('assigns someone who sees both projects, whichever of the two comes first', async () => {
      for (const assignFirst of [true, false]) {
        const moving = await assignable();
        const assign = () => run(owner(), 'issue.set_assignee', { issue_id: moving.id, assignee_id: projectMember() });
        const results = await whileLocked(
          holdCounter,
          ...(assignFirst
            ? [assign, () => move(owner(), moving.id, privateProject().id)]
            : [() => move(owner(), moving.id, privateProject().id), assign]),
        );
        expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
        expect(await issueRow(moving.id)).toMatchObject({
          projectId: privateProject().id,
          assigneeId: projectMember(),
        });
      }
    });

    it('unassigns on its own when the assignee comes with the old project and loses it to project.set_access first', async () => {
      // The source is made private and the move takes the issue out of it, in both orders. In each the assignee is
      // either still assigned to an issue they can see (the move came first) or unassigned (the access change did).
      for (const accessFirst of [true, false]) {
        const source = await createProject(database.db, { teamId: fixture.team.id });
        const moving = await createIssue(database.db, { projectId: source.id, assigneeId: teamMember() });
        const makePrivate = () =>
          run(owner(), 'project.set_access', { project_id: source.id, access: 'private', member_ids: [] });
        const out = () => move(owner(), moving.id, publicProject().id);
        const results = await whileLocked(holdCounter, ...(accessFirst ? [makePrivate, out] : [out, makePrivate]));
        expect(results.map((result) => result.status)).toEqual(['applied', 'applied']);
        expect((await issueRow(moving.id))?.projectId).toBe(publicProject().id);
        expect((await issueRow(moving.id))?.assigneeId).toBe(accessFirst ? null : teamMember());
      }
    });

    it('moves an issue that is moving somewhere else: the second move leaves from where the first one put it', async () => {
      const projectA = await createProject(database.db, { teamId: fixture.team.id });
      const projectB = await createProject(database.db, { teamId: fixture.team.id });
      const projectC = await createProject(database.db, { teamId: fixture.team.id });
      const moving = await createIssue(database.db, { projectId: projectA.id });
      const numberInB = await nextNumberOf(projectB.id);
      const numberInC = await nextNumberOf(projectC.id);

      const results = await whileLocked(
        holdCounter,
        () => move(owner(), moving.id, projectB.id),
        () => move(owner(), moving.id, projectC.id),
      );

      expect(results).toMatchObject([
        { status: 'applied', result: { number: numberInB } },
        { status: 'applied', result: { number: numberInC } },
      ]);
      expect(await issueRow(moving.id)).toMatchObject({ projectId: projectC.id, number: numberInC });
      expect((await aliasesOf(moving.id)).sort()).toEqual(
        [`${projectA.id}:${moving.number}`, `${projectB.id}:${numberInB}`, `${projectC.id}:${numberInC}`].sort(),
      );
      const entries = await eventsOf(moving.id, 'moved');
      expect(entries).toHaveLength(2);
      const sides = async (eventId: string) =>
        (await refsOf(eventId)).map(({ side, projectId }) => `${side}:${projectId}`).sort();
      expect(await sides(entries[0]?.id ?? '')).toEqual([`from:${projectA.id}`, `to:${projectB.id}`].sort());
      expect(await sides(entries[1]?.id ?? '')).toEqual([`from:${projectB.id}`, `to:${projectC.id}`].sort());
    });

    it('moves an issue that is moving into the same project once, and both answer its number', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      const moving = await createIssue(database.db, { projectId: publicProject().id });
      const numberInTarget = await nextNumberOf(target.id);

      const results = await whileLocked(
        holdCounter,
        () => move(owner(), moving.id, target.id),
        () => move(owner(), moving.id, target.id),
      );

      expect(results).toMatchObject([
        { status: 'applied', result: { number: numberInTarget } },
        { status: 'applied', result: { number: numberInTarget } },
      ]);
      expect(await nextNumberOf(target.id)).toBe((numberInTarget ?? 0) + 1);
      expect(await aliasesOf(moving.id)).toHaveLength(2);
      expect(await eventsOf(moving.id, 'moved')).toHaveLength(1);
    });

    it('never gives one number to two issues moving into the same project at once, with moves out of it', async () => {
      const target = await createProject(database.db, { teamId: fixture.team.id });
      const resident = await createIssue(database.db, { projectId: target.id });
      const movers = await Promise.all(
        [1, 2, 3, 4].map(() => createIssue(database.db, { projectId: publicProject().id })),
      );
      const results = await Promise.all([
        ...movers.map((mover) => move(owner(), mover.id, target.id)),
        move(owner(), resident.id, publicProject().id),
      ]);
      expect(results.map((result) => result.status)).toEqual(Array(5).fill('applied'));
      const numbers = await Promise.all(movers.map(async (mover) => (await issueRow(mover.id))?.number));
      expect(new Set(numbers).size).toBe(movers.length);
      expect(numbers).not.toContain(resident.number);
    });
  });
});
