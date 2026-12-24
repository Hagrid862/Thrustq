import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  WORKSPACE_EXPORT_FORMAT,
  WORKSPACE_EXPORT_VERSION,
  workspaceExportSchema,
} from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp, openApiDocument } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import {
  activityEvent,
  comment,
  document,
  issue,
  issueAlias,
  issueLabel,
  project,
  reaction,
  team as team_,
  teamStatus,
  workspaceMember,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createActivityEventRef,
  createComment,
  createCycle,
  createDocumentTemplate,
  createInitiative,
  createInitiativeProject,
  createInitiativeUpdate,
  createIssue,
  createIssueLabel,
  createIssueRelation,
  createIssueTemplate,
  createLabel,
  createProject,
  createProjectUpdate,
  createProjectUpdateComment,
  createProjectUpdateReaction,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { createLeakFixture, leakMarkers } from '../test/leak.js';
import { MAX_CONCURRENT_EXPORTS, WorkspaceExportService } from './workspace-export.service.js';

// `GET /api/workspaces/{workspaceId}/export` (#133, docs/guides/workspace-export.md).

const APP = 'https://thrustq.example.test';
const exportPath = (workspaceId: string) => `/api/workspaces/${workspaceId}/export`;

describe.runIf(hasTestDatabase)('GET /api/workspaces/{workspaceId}/export', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url, PUBLIC_APP_URL: APP });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => app?.close());

  /** The raw answer: the text of the body is kept as it was sent, not parsed by the test client. */
  const download = (workspaceId: string, userId: string | null) => {
    const call = request(app.getHttpServer())
      .get(exportPath(workspaceId))
      .buffer(true)
      .parse((response, done) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          text += chunk;
        });
        response.on('end', () => done(null, text));
      });
    if (userId) call.set(TEST_USER_HEADER, userId);
    return call.then((response) => ({
      status: response.status,
      headers: response.headers,
      text: response.body as string,
    }));
  };

  const expectError = (answer: { status: number; text: string }, status: number, code: string) => {
    expect(answer.status, answer.text).toBe(status);
    expect(apiErrorSchema.parse(JSON.parse(answer.text)).code).toBe(code);
  };

  it('is in the OpenAPI contract', () => {
    const operation = openApiDocument(app).paths['/api/workspaces/{workspaceId}/export']?.get;
    expect(operation?.responses['200']).toBeDefined();
    expect(operation?.responses['403']).toBeDefined();
    expect(operation?.responses['404']).toBeDefined();
  });

  it('needs a session', async () => {
    const fixture = await createLeakFixture(database.db);
    expectError(await download(fixture.workspace.id, null), 401, 'unauthorized');
  });

  it('is for owners: a member gets 403 and no data, a stranger or a former member 404', async () => {
    const fixture = await createLeakFixture(database.db);
    const { viewers } = fixture;
    const markers = [...leakMarkers(fixture.public), ...leakMarkers(fixture.private)];
    const refused = async (userId: string, workspaceId: string, status: number, code: string) => {
      const answer = await download(workspaceId, userId);
      expectError(answer, status, code);
      expect(answer.headers['content-disposition']).toBeUndefined();
      for (const marker of markers) expect(answer.text).not.toContain(marker);
    };
    for (const member of [viewers.teamMember, viewers.projectMember, viewers.nonMember]) {
      await refused(member.actor.userId, fixture.workspace.id, 403, 'forbidden');
    }
    for (const stranger of [viewers.removedMember, viewers.outsider, viewers.outsiderAtHome]) {
      await refused(stranger.actor.userId, fixture.workspace.id, 404, 'not_found');
    }
    // A malformed id is not a workspace either.
    expect((await download('not-a-uuid', viewers.owner.actor.userId)).status).toBe(400);
  });

  it('gives an owner the whole workspace as one valid file, and nothing of another one', async () => {
    const fixture = await createLeakFixture(database.db);
    const ownerId = fixture.viewers.owner.actor.userId;
    const workspaceId = fixture.workspace.id;
    const other = await createLeakFixture(database.db);

    const answer = await download(workspaceId, ownerId);
    expect(answer.status, answer.text).toBe(200);
    expect(answer.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.headers['content-disposition']).toMatch(
      new RegExp(`^attachment; filename="${fixture.workspace.slug}-export-\\d{4}-\\d{2}-\\d{2}\\.json"$`),
    );
    const file = workspaceExportSchema.parse(JSON.parse(answer.text));
    expect(file.format).toBe(WORKSPACE_EXPORT_FORMAT);
    expect(file.version).toBe(WORKSPACE_EXPORT_VERSION);
    expect(file.workspace).toMatchObject({
      id: workspaceId,
      name: fixture.workspace.name,
      slug: fixture.workspace.slug,
    });

    // The private project too, though the owner is not one of its members (owners see everything).
    const projectIds = file.projects.map((row) => row.id);
    expect(projectIds).toEqual(expect.arrayContaining([fixture.public.project.id, fixture.private.project.id]));
    expect(file.projects.find((row) => row.id === fixture.private.project.id)).toMatchObject({
      access: 'private',
      memberIds: [fixture.viewers.projectMember.actor.userId, fixture.viewers.removedMember.actor.userId].sort(),
    });
    const issues = new Map(file.issues.map((row) => [row.id, row]));
    const exported = issues.get(fixture.private.issue.id);
    expect(exported).toMatchObject({
      identifier: `${fixture.private.project.prefix}-${fixture.private.issue.number}`,
      title: fixture.private.issue.title,
    });
    expect(exported?.comments.map((row) => row.body)).toEqual([fixture.private.comment.body]);
    expect(exported?.activity.map((row) => row.kind)).toEqual(['issue_created', 'comment_created']);

    // People: current and former, so what names them still makes sense.
    const members = new Map(file.members.map((row) => [row.userId, row]));
    expect(members.get(ownerId)).toMatchObject({ role: 'owner', removedAt: null });
    expect(members.get(fixture.viewers.removedMember.actor.userId)?.removedAt).not.toBeNull();

    // Nothing from the other workspace.
    for (const marker of [...leakMarkers(other.public), ...leakMarkers(other.private)]) {
      expect(answer.text).not.toContain(marker);
    }
  });

  it('carries templates and the files of the exported issues (#776)', async () => {
    const owner = await createWorkspaceMember(database.db, { role: 'owner' });
    const { workspaceId, userId } = owner;
    const team = await createTeam(database.db, { workspaceId });
    await createTeamMember(database.db, { teamId: team.id, userId });
    const home = await createProject(database.db, { teamId: team.id, workspaceId });
    const kept = await createIssue(database.db, { projectId: home.id, creatorId: userId });
    const trashed = await createIssue(database.db, { projectId: home.id, creatorId: userId });
    const subIssue = {
      title: 'Numbers',
      description: '',
      status: null,
      priority: null,
      estimate: null,
      assignee_id: null,
      label_ids: [],
    };
    const [queued] = await database.db
      .insert(teamStatus)
      .values({ workspaceId, teamId: team.id, category: 'todo', name: 'Queued' })
      .returning({ id: teamStatus.id });
    const template = await createIssueTemplate(database.db, {
      workspaceId,
      createdBy: userId,
      teamId: team.id,
      title: 'Weekly report',
      status: 'todo',
      statusId: queued?.id,
      subIssues: [subIssue],
    });
    const notes = await createDocumentTemplate(database.db, {
      workspaceId,
      createdBy: userId,
      teamId: team.id,
      content: 'Agenda',
    });
    const bytes = Buffer.from([0, 1, 2, 250, 251, 252]);
    const upload = async (of: string, name: string, place: 'issues' | 'documents' = 'issues') => {
      const response = await request(app.getHttpServer())
        .post(`/api/${place}/${of}/attachments`)
        .set(TEST_USER_HEADER, userId)
        .set('Content-Type', 'application/octet-stream')
        .set('X-File-Name', encodeURIComponent(name))
        .send(bytes);
      expect(response.status, response.text).toBe(201);
      return response.body as { id: string };
    };
    const uploaded = await upload(kept.id, 'numbers.bin');
    await upload(trashed.id, 'gone.bin');
    await database.db.update(issue).set({ deletedAt: new Date() }).where(eq(issue.id, trashed.id));
    const [written, binned] = await database.db
      .insert(document)
      .values(['Written', 'Binned'].map((title) => ({ workspaceId, title, creatorId: userId, updatedBy: userId })))
      .returning({ id: document.id });
    if (!written || !binned) throw new Error('The documents were not made');
    const paper = await upload(written.id, 'paper.bin', 'documents');
    await upload(binned.id, 'gone-too.bin', 'documents');
    await database.db
      .update(document)
      .set({ deletedAt: new Date(), deletedBy: userId })
      .where(eq(document.id, binned.id));

    const answer = await download(workspaceId, userId);
    const file = workspaceExportSchema.parse(JSON.parse(answer.text));
    expect(file.documentTemplates).toMatchObject([{ id: notes.id, teamId: team.id, content: 'Agenda' }]);
    expect(file.templates).toEqual([
      expect.objectContaining({
        id: template.id,
        teamId: team.id,
        title: 'Weekly report',
        status: 'todo',
        statusId: queued?.id,
        subIssues: [subIssue],
        repeat: null,
      }),
    ]);
    const exported = new Map(file.attachments.map((row) => [row.id, row]));
    expect([...exported.keys()].sort()).toEqual([uploaded.id, paper.id].sort());
    expect(exported.get(uploaded.id)).toMatchObject({
      issueId: kept.id,
      documentId: null,
      uploaderId: userId,
      name: 'numbers.bin',
      size: bytes.length,
      data: bytes.toString('base64'),
    });
    expect(exported.get(paper.id)).toMatchObject({ issueId: null, documentId: written.id, name: 'paper.bin' });
  });

  it('carries initiatives, their projects and their updates (#709)', async () => {
    const { workspaceId, userId } = await createWorkspaceMember(database.db, { role: 'owner' });
    const team = await createTeam(database.db, { workspaceId });
    const secret = await createProject(database.db, { teamId: team.id, workspaceId, access: 'private' });
    const goal = await createInitiative(database.db, {
      workspaceId,
      creatorId: userId,
      ownerId: userId,
      status: 'active',
      targetDate: '2027-03-01',
    });
    await createInitiativeProject(database.db, { initiativeId: goal.id, projectId: secret.id });
    const report = await createInitiativeUpdate(database.db, { initiativeId: goal.id, authorId: userId });
    // Another workspace's, which must not be in the file.
    const { id: otherId } = await createWorkspace(database.db);
    const other = await createInitiative(database.db, { workspaceId: otherId });

    const answer = await download(workspaceId, userId);
    const file = workspaceExportSchema.parse(JSON.parse(answer.text));
    expect(file.initiatives).toEqual([
      expect.objectContaining({
        id: goal.id,
        name: goal.name,
        status: 'active',
        ownerId: userId,
        creatorId: userId,
        targetDate: '2027-03-01',
        projectIds: [secret.id],
      }),
    ]);
    expect(file.initiativeUpdates).toEqual([
      expect.objectContaining({ id: report.id, initiativeId: goal.id, body: report.body, editedAt: null }),
    ]);
    expect(answer.text).not.toContain(other.id);
  });

  it('carries comment threads and reactions (#695)', async () => {
    const owner = await createWorkspaceMember(database.db, { role: 'owner' });
    const { workspaceId, userId } = owner;
    const team = await createTeam(database.db, { workspaceId });
    await createTeamMember(database.db, { teamId: team.id, userId });
    const home = await createProject(database.db, { teamId: team.id, workspaceId });
    const target = await createIssue(database.db, { projectId: home.id, creatorId: userId });
    const resolvedAt = new Date('2026-12-02T10:00:00.000Z');
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute));
    const first = await createComment(database.db, {
      issueId: target.id,
      authorId: userId,
      createdAt: at(0),
      resolvedAt,
      resolvedBy: userId,
    });
    const second = await createComment(database.db, {
      issueId: target.id,
      authorId: userId,
      createdAt: at(1),
      parentId: first.id,
    });
    await database.db.insert(reaction).values([
      { issueId: target.id, userId, emoji: '🚀', createdAt: at(2) },
      { issueId: target.id, commentId: first.id, userId, emoji: '👍', createdAt: at(3) },
    ]);

    const answer = await download(workspaceId, userId);
    const file = workspaceExportSchema.parse(JSON.parse(answer.text));
    const exported = file.issues.find((row) => row.id === target.id);
    expect(exported?.reactions).toEqual([{ userId, emoji: '🚀', createdAt: at(2).toISOString() }]);
    expect(exported?.comments).toEqual([
      expect.objectContaining({
        id: first.id,
        parentId: null,
        resolvedAt: resolvedAt.toISOString(),
        resolvedById: userId,
        reactions: [{ userId, emoji: '👍', createdAt: at(3).toISOString() }],
      }),
      expect.objectContaining({ id: second.id, parentId: first.id, resolvedAt: null, reactions: [] }),
    ]);
  });

  it('carries the comments and reactions of project updates (#775)', async () => {
    const owner = await createWorkspaceMember(database.db, { role: 'owner' });
    const { workspaceId, userId } = owner;
    const team = await createTeam(database.db, { workspaceId });
    await createTeamMember(database.db, { teamId: team.id, userId });
    const home = await createProject(database.db, { teamId: team.id, workspaceId });
    const report = await createProjectUpdate(database.db, { projectId: home.id, authorId: userId });
    const reply = await createProjectUpdateComment(database.db, { projectUpdateId: report.id });
    await createProjectUpdateReaction(database.db, { projectUpdateId: report.id, emoji: '🚀' });
    await createProjectUpdateReaction(database.db, { projectUpdateId: report.id, commentId: reply.id, emoji: '👍' });

    const answer = await download(workspaceId, userId);
    const file = workspaceExportSchema.parse(JSON.parse(answer.text));
    expect(file.projectUpdates).toEqual([
      expect.objectContaining({
        id: report.id,
        reactions: [expect.objectContaining({ userId, emoji: '🚀' })],
        comments: [
          expect.objectContaining({
            id: reply.id,
            body: reply.body,
            reactions: [expect.objectContaining({ userId, emoji: '👍' })],
          }),
        ],
      }),
    ]);
  });

  it('carries labels, previous IDs, moves, edited comments, parents and due dates', async () => {
    const owner = await createWorkspaceMember(database.db, { role: 'owner' });
    const { workspaceId } = owner;
    const team = await createTeam(database.db, { workspaceId });
    await createTeamMember(database.db, { teamId: team.id, userId: owner.userId });
    const home = await createProject(database.db, { teamId: team.id, workspaceId });
    const label = await createLabel(database.db, { workspaceId, name: 'Bug', color: 'red' });
    const parent = await createIssue(database.db, { projectId: home.id, creatorId: owner.userId, title: 'Parent' });
    const child = await createIssue(database.db, {
      projectId: home.id,
      creatorId: owner.userId,
      parentId: parent.id,
      assigneeId: owner.userId,
      status: 'in_progress',
      priority: 'high',
      dueDate: '2026-12-31',
      description: '# Heading\n\nSome **Markdown**.',
    });
    await createIssueLabel(database.db, { issueId: child.id, labelId: label.id });
    const edited = new Date('2026-12-01T10:00:00.000Z');
    const reply = await createComment(database.db, {
      issueId: child.id,
      authorId: owner.userId,
      body: 'Edited comment',
      editedAt: edited,
    });
    const movedIssue = await createIssue(database.db, { projectId: home.id, creatorId: owner.userId });
    const movedEvent = await database.db
      .insert(activityEvent)
      .values({ issueId: movedIssue.id, actorId: owner.userId, kind: 'moved', data: {} })
      .returning();
    const from = await createProject(database.db, { teamId: team.id, workspaceId, prefix: 'OLDP' });
    await database.db.insert(issueAlias).values({ issueId: movedIssue.id, projectId: from.id, number: 7 });
    const eventId = movedEvent[0]?.id as string;
    await createActivityEventRef(database.db, {
      activityEventId: eventId,
      side: 'from',
      projectId: from.id,
      number: 7,
    });
    await createActivityEventRef(database.db, {
      activityEventId: eventId,
      side: 'to',
      projectId: home.id,
      number: movedIssue.number,
    });

    const answer = await download(workspaceId, owner.userId);
    expect(answer.status, answer.text).toBe(200);
    const file = workspaceExportSchema.parse(JSON.parse(answer.text));
    const byId = new Map(file.issues.map((row) => [row.id, row]));

    expect(file.labels).toEqual([expect.objectContaining({ id: label.id, name: 'Bug', color: 'red' })]);
    expect(file.teams).toEqual([
      expect.objectContaining({ id: team.id, defaultProjectId: team.defaultProjectId, memberIds: [owner.userId] }),
    ]);
    expect(byId.get(child.id)).toMatchObject({
      parentId: parent.id,
      assigneeId: owner.userId,
      status: 'in_progress',
      priority: 'high',
      dueDate: '2026-12-31',
      description: '# Heading\n\nSome **Markdown**.',
      labelIds: [label.id],
      previousIdentifiers: [],
      comments: [{ id: reply.id, body: 'Edited comment', editedAt: edited.toISOString() }],
    });
    const moved = byId.get(movedIssue.id);
    expect(moved?.previousIdentifiers).toEqual(['OLDP-7']);
    expect(moved?.activity.find((row) => row.kind === 'moved')?.moved).toEqual({
      from: { projectId: from.id, identifier: 'OLDP-7' },
      to: { projectId: home.id, identifier: moved?.identifier },
    });
  });

  it("carries the cycles and each issue's cycle, also in a private project, and none of another workspace", async () => {
    const fixture = await createLeakFixture(database.db);
    const other = await createLeakFixture(database.db);
    const { workspace, team } = fixture;
    const marker = `Secret sprint ${team.id}`;
    const past = await createCycle(database.db, {
      teamId: team.id,
      name: marker,
      startsOn: '2026-11-30',
      endsOn: '2026-12-13',
    });
    const running = await createCycle(database.db, { teamId: team.id, startsOn: '2026-12-14', endsOn: '2026-12-27' });
    const otherCycle = await createCycle(database.db, { teamId: other.team.id, name: `Other sprint ${other.team.id}` });
    await database.db
      .update(team_)
      .set({ cyclesEnabled: true, cycleLengthWeeks: 2, cycleStartWeekday: 1 })
      .where(eq(team_.id, team.id));
    // An issue in the private project, in the running cycle, and one in the public project with none.
    await database.db.update(issue).set({ cycleId: running.id }).where(eq(issue.id, fixture.private.issue.id));
    // An old entry names a past cycle by id: the file must hold that cycle to make it resolvable.
    await database.db.insert(activityEvent).values({
      issueId: fixture.private.issue.id,
      actorId: fixture.viewers.owner.actor.userId,
      kind: 'cycle_changed',
      data: { from: past.id, to: running.id },
    });

    const answer = await download(workspace.id, fixture.viewers.owner.actor.userId);
    expect(answer.status, answer.text).toBe(200);
    const file = workspaceExportSchema.parse(JSON.parse(answer.text));
    expect(file.version).toBe(2);
    expect(file.cycles).toEqual([
      {
        id: past.id,
        teamId: team.id,
        number: past.number,
        name: marker,
        startsOn: '2026-11-30',
        endsOn: '2026-12-13',
        description: '',
        createdAt: past.createdAt.toISOString(),
      },
      {
        id: running.id,
        teamId: team.id,
        number: running.number,
        name: null,
        startsOn: '2026-12-14',
        endsOn: '2026-12-27',
        description: '',
        createdAt: running.createdAt.toISOString(),
      },
    ]);
    expect(file.teams.find((row) => row.id === team.id)).toMatchObject({
      cyclesEnabled: true,
      cycleLengthWeeks: 2,
      cycleStartWeekday: 1,
    });
    const issues = new Map(file.issues.map((row) => [row.id, row]));
    expect(issues.get(fixture.private.issue.id)?.cycleId).toBe(running.id);
    expect(issues.get(fixture.public.issue.id)?.cycleId).toBeNull();
    // Every cycle an issue or its Activity names is in the file.
    const cycleIds = new Set(file.cycles.map((row) => row.id));
    for (const row of file.issues) {
      if (row.cycleId) expect(cycleIds.has(row.cycleId)).toBe(true);
      for (const event of row.activity) {
        if (event.kind !== 'cycle_changed') continue;
        expect(cycleIds.has(event.data.from as string)).toBe(true);
        expect(cycleIds.has(event.data.to as string)).toBe(true);
      }
    }
    // The cycles come before the issues, so the file still ends as the guide says.
    expect(answer.text.indexOf('"cycles"')).toBeLessThan(answer.text.indexOf('"issues"'));
    expect(answer.text.endsWith('\n  ]\n}\n')).toBe(true);
    // Nothing of the other workspace's cycle.
    expect(answer.text).not.toContain(otherCycle.id);
    expect(answer.text).not.toContain(`Other sprint ${other.team.id}`);
  });

  it('gives nobody but an owner a cycle: every other person of the fixture gets an error with none of it', async () => {
    const fixture = await createLeakFixture(database.db);
    const marker = `Secret sprint ${fixture.team.id}`;
    const cycle = await createCycle(database.db, { teamId: fixture.team.id, name: marker });
    await database.db.update(issue).set({ cycleId: cycle.id }).where(eq(issue.id, fixture.private.issue.id));
    for (const viewer of Object.values(fixture.viewers)) {
      if (viewer === fixture.viewers.owner) continue;
      const answer = await download(fixture.workspace.id, viewer.actor.userId);
      expect(answer.status, viewer.name).toBeGreaterThanOrEqual(400);
      for (const secret of [cycle.id, marker]) expect(answer.text, viewer.name).not.toContain(secret);
    }
  });

  it('lists each relation once, in batches, with its type and both issues, and none of another workspace', async () => {
    const owner = await createWorkspaceMember(database.db, { role: 'owner' });
    const { workspaceId, userId } = owner;
    const team = await createTeam(database.db, { workspaceId });
    const open = await createProject(database.db, { teamId: team.id, workspaceId });
    const secret = await createProject(database.db, { teamId: team.id, workspaceId, access: 'private' });
    const ids: string[] = [];
    for (const home of [open, open, open, secret, secret]) {
      ids.push((await createIssue(database.db, { projectId: home.id, creatorId: userId })).id);
    }
    const [a, b, c, d, e] = ids as [string, string, string, string, string];
    const relate = (issueId: string, relatedIssueId: string, type: 'blocks' | 'related' | 'duplicate_of') =>
      createIssueRelation(database.db, { issueId, relatedIssueId, type, createdBy: userId });
    const made = [
      await relate(a, b, 'blocks'),
      await relate(b, c, 'duplicate_of'),
      await relate(c, d, 'related'),
      await relate(e, a, 'blocks'),
      await relate(d, e, 'blocks'),
    ];
    // What the mutation writes for `relation_added`: an entry on the issue, and a ref to the other issue.
    const entry = await database.db
      .insert(activityEvent)
      .values({ issueId: a, actorId: userId, kind: 'relation_added', data: { type: 'blocks' } })
      .returning();
    const [otherIssue] = await database.db.select().from(issue).where(eq(issue.id, b));
    await createActivityEventRef(database.db, {
      activityEventId: entry[0]?.id as string,
      side: 'other',
      projectId: open.id,
      number: otherIssue?.number as number,
    });
    // Another workspace's relation is not in this file.
    const foreign = await createIssueRelation(database.db, {});

    const answer = await download(workspaceId, userId);
    expect(answer.status, answer.text).toBe(200);
    const file = workspaceExportSchema.parse(JSON.parse(answer.text));
    expect(file.relations.map((row) => row.id).sort()).toEqual(made.map((row) => row.id).sort());
    expect(file.relations.find((row) => row.id === made[1]?.id)).toEqual({
      id: made[1]?.id,
      issueId: b,
      relatedIssueId: c,
      type: 'duplicate_of',
      createdBy: userId,
      createdAt: made[1]?.createdAt.toISOString(),
    });
    const ofA = file.issues.find((row) => row.id === a)?.activity.find((row) => row.kind === 'relation_added');
    expect(ofA).toMatchObject({
      data: { type: 'blocks' },
      moved: null,
      relatedIssue: { projectId: open.id, identifier: `${open.prefix}-${otherIssue?.number}` },
    });
    expect(file.issues.flatMap((row) => row.activity).filter((row) => row.relatedIssue !== null)).toHaveLength(1);
    const issueIds = new Set(file.issues.map((row) => row.id));
    expect(file.relations.every((row) => issueIds.has(row.issueId) && issueIds.has(row.relatedIssueId))).toBe(true);
    expect(answer.text).not.toContain(foreign.id);
    // The file still ends as the guide says, and the relations come after the issues, read in batches of two.
    expect(answer.text.endsWith('\n  ]\n}\n')).toBe(true);
    expect(answer.text.indexOf('"relations"')).toBeGreaterThan(answer.text.indexOf('"issues"'));
    const chunks: string[] = [];
    await app
      .get(WorkspaceExportService)
      .export(
        userId,
        workspaceId,
        { start: () => {}, write: async (chunk) => void chunks.push(chunk) },
        { batchSize: 2 },
      );
    expect(workspaceExportSchema.parse(JSON.parse(chunks.join(''))).relations.map((row) => row.id)).toEqual(
      file.relations.map((row) => row.id),
    );
    expect(chunks.filter((chunk) => chunk.includes('"relatedIssueId"'))).toHaveLength(3);
  });

  it('exports a workspace of 1,000 issues as valid JSON, in batches', async () => {
    const owner = await createWorkspaceMember(database.db, { role: 'owner' });
    const { workspaceId, userId } = owner;
    const team = await createTeam(database.db, { workspaceId });
    const projects = [
      await createProject(database.db, { teamId: team.id, workspaceId }),
      await createProject(database.db, { teamId: team.id, workspaceId, access: 'private' }),
      await createProject(database.db, { teamId: team.id, workspaceId }),
    ];
    const label = await createLabel(database.db, { workspaceId });

    // Rows are inserted in bulk: a thousand factory calls are a thousand transactions.
    const TOTAL = 1000;
    const rows = Array.from({ length: TOTAL }, (_, index) => {
      const home = projects[index % projects.length] as (typeof projects)[number];
      return {
        projectId: home.id,
        number: Math.floor(index / projects.length) + 1,
        title: `Seeded issue ${index + 1} “with”   odd characters, "quotes" and \\ backslashes`,
        description: index % 7 === 0 ? `# Issue ${index}\n\n${'Some text. '.repeat(40)}` : '',
        status: (['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'] as const)[index % 6],
        creatorId: userId,
      };
    });
    const inserted = await database.db.insert(issue).values(rows).returning({
      id: issue.id,
      projectId: issue.projectId,
      number: issue.number,
    });
    expect(inserted).toHaveLength(TOTAL);
    await database.db
      .insert(issueAlias)
      .values(inserted.map((row) => ({ issueId: row.id, projectId: row.projectId, number: row.number })));
    await database.db.insert(activityEvent).values(
      inserted.flatMap((row) => [
        { issueId: row.id, actorId: userId, kind: 'issue_created' as const, data: {} },
        { issueId: row.id, actorId: userId, kind: 'status_changed' as const, data: { from: 'backlog', to: 'todo' } },
      ]),
    );
    await database.db
      .insert(comment)
      .values(
        inserted
          .filter((_, index) => index % 5 === 0)
          .map((row) => ({ issueId: row.id, authorId: userId, body: `Comment on ${row.id}` })),
      );
    await database.db
      .insert(issueLabel)
      .values(inserted.filter((_, index) => index % 3 === 0).map((row) => ({ issueId: row.id, labelId: label.id })));
    for (const home of projects) {
      await database.db
        .update(project)
        .set({ nextIssueNumber: Math.ceil(TOTAL / projects.length) + 1 })
        .where(eq(project.id, home.id));
    }

    // Over HTTP: valid JSON, every issue once, and the shape documented.
    const answer = await download(workspaceId, userId);
    expect(answer.status, answer.text.slice(0, 500)).toBe(200);
    const file = workspaceExportSchema.parse(JSON.parse(answer.text));
    expect(file.issues).toHaveLength(TOTAL);
    expect(new Set(file.issues.map((row) => row.id)).size).toBe(TOTAL);
    expect(new Set(file.issues.map((row) => row.identifier)).size).toBe(TOTAL);
    expect(file.issues.reduce((sum, row) => sum + row.comments.length, 0)).toBe(TOTAL / 5);
    expect(file.issues.every((row) => row.activity.length === 2)).toBe(true);
    expect(file.issues.filter((row) => row.labelIds.length > 0)).toHaveLength(Math.ceil(TOTAL / 3));
    // Projects in prefix order, the issues of each by number.
    const positions = file.issues.map((row) => [
      file.projects.findIndex((home) => home.id === row.projectId),
      row.number,
    ]);
    expect(positions).toEqual(
      [...positions].sort((a, b) => (a[0] as number) - (b[0] as number) || (a[1] as number) - (b[1] as number)),
    );
    // The special characters survive the round trip.
    expect(file.issues.map((row) => row.title)).toContain(rows[0]?.title);

    // Streamed: the service writes a head and then the issues batch by batch, never the file as one string.
    const service = app.get(WorkspaceExportService);
    const chunks: string[] = [];
    await service.export(
      userId,
      workspaceId,
      { start: () => {}, write: async (chunk) => void chunks.push(chunk) },
      { batchSize: 100 },
    );
    expect(chunks.length).toBeGreaterThanOrEqual(1 + TOTAL / 100);
    expect(Math.max(...chunks.map((chunk) => chunk.length))).toBeLessThan(answer.text.length / 4);
    const streamed = workspaceExportSchema.parse(JSON.parse(chunks.join('')));
    expect({ ...streamed, exportedAt: null }).toEqual({ ...file, exportedAt: null });
  }, 60_000);

  it('stops, and releases its connection, when the client goes away halfway', async () => {
    const owner = await createWorkspaceMember(database.db, { role: 'owner' });
    const team = await createTeam(database.db, { workspaceId: owner.workspaceId });
    const home = await createProject(database.db, { teamId: team.id, workspaceId: owner.workspaceId });
    for (let n = 0; n < 5; n++) await createIssue(database.db, { projectId: home.id, creatorId: owner.userId });

    const service = app.get(WorkspaceExportService);
    let writes = 0;
    await expect(
      service.export(
        owner.userId,
        owner.workspaceId,
        {
          start: () => {},
          write: async () => {
            if (++writes === 3) throw new Error('The client closed the connection');
          },
        },
        { batchSize: 2 },
      ),
    ).rejects.toThrow('The client closed the connection');
    expect(writes).toBe(3);
    // The snapshot transaction is over: a write that needs the rows it read does not wait on it.
    await database.db.update(issue).set({ title: 'After the abort' }).where(eq(issue.projectId, home.id));
    expect((await download(owner.workspaceId, owner.userId)).status).toBe(200);
  });

  it('refuses before sending anything when the person is no longer an owner', async () => {
    const owner = await createWorkspaceMember(database.db, { role: 'owner' });
    await database.db
      .update(workspaceMember)
      .set({ role: 'member' })
      .where(and(eq(workspaceMember.workspaceId, owner.workspaceId), eq(workspaceMember.userId, owner.userId)));
    let started = false;
    await expect(
      app.get(WorkspaceExportService).export(owner.userId, owner.workspaceId, {
        start: () => {
          started = true;
        },
        write: async () => {},
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(started).toBe(false);
  });

  describe('concurrent exports', () => {
    /** An export that stays open until `release` is called, once it has sent its first piece. */
    const held = async (service: WorkspaceExportService, workspaceId: string, userId: string) => {
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let reached: () => void = () => {};
      const first = new Promise<void>((resolve) => {
        reached = resolve;
      });
      let sent = false;
      const done = service.export(userId, workspaceId, {
        start: () => {},
        write: async () => {
          if (!sent) {
            sent = true;
            reached();
            await gate;
          }
        },
      });
      await first;
      return { done, release };
    };
    const ownerOfNewWorkspace = () => createWorkspaceMember(database.db, { role: 'owner' });

    it('refuses a further export of a workspace that is being exported, and the ones over the cap, with 429', async () => {
      const service = app.get(WorkspaceExportService);
      const people = await Promise.all(Array.from({ length: MAX_CONCURRENT_EXPORTS + 1 }, ownerOfNewWorkspace));
      const running = [];
      for (const person of people.slice(0, MAX_CONCURRENT_EXPORTS)) {
        running.push(await held(service, person.workspaceId, person.userId));
      }
      const first = people[0] as (typeof people)[number];
      const extra = people[MAX_CONCURRENT_EXPORTS] as (typeof people)[number];
      const sink = { start: () => {}, write: async () => {} };

      // The same workspace again, and another one while the cap is reached.
      for (const person of [first, extra]) {
        await expect(service.export(person.userId, person.workspaceId, sink)).rejects.toMatchObject({ status: 429 });
      }
      // Over HTTP it is the error body with `Retry-After`.
      const answer = await download(extra.workspaceId, extra.userId);
      expectError(answer, 429, 'rate_limited');
      expect(answer.headers['retry-after']).toBe('30');

      // Someone who may not export neither takes a place nor learns that none is left.
      const member = await createWorkspaceMember(database.db, { workspaceId: first.workspaceId });
      expectError(await download(first.workspaceId, member.userId), 403, 'forbidden');

      // A place frees when an export ends, whichever way it ends.
      running[0]?.release();
      await running[0]?.done;
      const afterwards = await download(extra.workspaceId, extra.userId);
      expect(afterwards.status, afterwards.text.slice(0, 200)).toBe(200);
      running[1]?.release();
      await running[1]?.done;
    });

    it('frees its place when an export fails halfway', async () => {
      const service = app.get(WorkspaceExportService);
      const person = await ownerOfNewWorkspace();
      await expect(
        service.export(person.userId, person.workspaceId, {
          start: () => {},
          write: async () => {
            throw new Error('The client stopped reading the export');
          },
        }),
      ).rejects.toThrow('stopped reading');
      expect((await download(person.workspaceId, person.userId)).status).toBe(200);
    });
  });
});
