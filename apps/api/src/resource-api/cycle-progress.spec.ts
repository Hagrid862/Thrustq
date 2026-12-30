import type { INestApplication } from '@nestjs/common';
import { addDays, type CycleProgress, cycleProgressSchema, utcDate } from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { startApp } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createActivityEvent,
  createCycle,
  createIssue,
  createIssueLabel,
  createLabel,
  createProject,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';

// `GET /api/cycles/{cycleId}/progress` and the `state` filter of the cycle list, as an agent reads them.

describe.runIf(hasTestDatabase)('cycle progress', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let owner: string;
  let member: string;
  let workspaceId: string;
  let teamId: string;
  let ownerId: string;
  let memberId: string;
  let projectId: string;
  let privateId: string;
  let labelId: string;
  let past: string;
  let current: string;
  let upcoming: string;
  const today = utcDate(new Date());
  const day = (offset: number) => addDays(today, offset);
  const at = (offset: number) => new Date(`${day(offset)}T12:00:00.000Z`);

  beforeAll(async () => {
    app = await startApp(database.url);
    const db = database.db;
    workspaceId = (await createWorkspace(db)).id;
    ownerId = (await createUser(db, { name: 'Ana' })).id;
    await createWorkspaceMember(db, { workspaceId, userId: ownerId, role: 'owner' });
    memberId = (await createUser(db, { name: 'Ben' })).id;
    await createWorkspaceMember(db, { workspaceId, userId: memberId });
    teamId = (await createTeam(db, { workspaceId, name: 'Core', estimateScale: 'fibonacci' })).id;
    await createTeamMember(db, { teamId, userId: memberId });
    projectId = (await createProject(db, { teamId, name: 'Web', prefix: 'WEB' })).id;
    privateId = (await createProject(db, { teamId, name: 'Secret', prefix: 'SEC', access: 'private' })).id;
    labelId = (await createLabel(db, { workspaceId, name: 'Bug' })).id;
    past = (await createCycle(db, { teamId, startsOn: day(-21), endsOn: day(-8), createdAt: at(-30) })).id;
    current = (await createCycle(db, { teamId, startsOn: day(-7), endsOn: day(6), createdAt: at(-30) })).id;
    upcoming = (await createCycle(db, { teamId, startsOn: day(7), endsOn: day(20), createdAt: at(-30) })).id;
    const tokens = app.get(ApiTokenService);
    const token = async (userId: string) =>
      (await tokens.create(userId, { name: 'agent', scope: 'read', expiresInDays: 30 })).secret;
    owner = await token(ownerId);
    member = await token(memberId);

    const make = (over: Parameters<typeof createIssue>[1]) =>
      createIssue(db, { projectId, creatorId: ownerId, cycleId: current, createdAt: at(-7), ...over });
    const done = await make({ status: 'done', assigneeId: memberId, priority: 'high', estimate: 3 });
    await createIssueLabel(db, { issueId: done.id, labelId });
    await make({ status: 'in_progress', estimate: 5 });
    await make({ status: 'canceled' });
    await make({ status: 'todo', projectId: privateId });
    await make({ status: 'todo', deletedAt: new Date() });

    // One that was in the past cycle and unfinished, and rolled over into the current one.
    const rolled = await make({ status: 'in_progress', createdAt: at(-20) });
    await createActivityEvent(db, {
      issueId: rolled.id,
      actorId: ownerId,
      kind: 'cycle_rollover',
      data: { from: past, to: current },
      createdAt: at(-7),
    });
    await createIssue(db, { projectId, creatorId: ownerId, cycleId: past, status: 'done', createdAt: at(-20) });
  });
  afterAll(() => app?.close());

  const get = async (path: string, secret = owner) => {
    const answer = await request(app.getHttpServer()).get(`/api${path}`).set('Authorization', `Bearer ${secret}`);
    expect(answer.status, `${path}: ${answer.text?.slice(0, 500)}`).toBe(200);
    return answer.body;
  };
  const progressOf = async (cycleId: string, secret = owner): Promise<CycleProgress> =>
    cycleProgressSchema.parse(await get(`/cycles/${cycleId}/progress`, secret));

  it('counts the running cycle, day by day and by who and what', async () => {
    const found = await progressOf(current);

    expect(found).toMatchObject({ state: 'current', scope: 4, started: 2, completed: 1, team_id: teamId });
    expect(found.points).toEqual({ scope: 8, started: 5, completed: 3 });
    expect(found.days).toHaveLength(8);
    expect(found.days.at(-1)).toMatchObject({ date: today, scope: 4, completed: 1 });
    expect(found.assignees).toEqual(
      [
        { id: memberId, name: 'Ben', scope: 1, started: 0, completed: 1 },
        { id: null, name: null, scope: 3, started: 2, completed: 0 },
      ].sort((a, b) => b.scope - a.scope),
    );
    expect(found.labels.map(({ name, scope }) => [name, scope])).toEqual([
      [null, 3],
      ['Bug', 1],
    ]);
    expect(found.priorities.map(({ priority }) => priority)).toEqual(['high', 'none']);
    expect(found.projects.map(({ name, scope }) => [name, scope])).toEqual([
      ['Web', 3],
      ['Secret', 1],
    ]);
  });

  it('counts only what the caller can see', async () => {
    const found = await progressOf(current, member);

    expect(found).toMatchObject({ scope: 3, completed: 1 });
    expect(found.projects.map(({ name }) => name)).toEqual(['Web']);
    expect(JSON.stringify(found)).not.toContain('Secret');
  });

  it('reads a finished cycle as it ended, what rolled over included', async () => {
    const found = await progressOf(past);

    expect(found).toMatchObject({ state: 'past', scope: 2, completed: 1 });
    expect(found.days).toHaveLength(14);
  });

  it('has no days before a cycle starts', async () => {
    expect(await progressOf(upcoming)).toMatchObject({ state: 'upcoming', scope: 0, days: [], points: null });
  });

  it('lists the past, running or coming cycles alone', async () => {
    const listed = async (state: string) =>
      (await get(`/workspaces/${workspaceId}/cycles?state=${state}`)).cycles.map((each: { id: string }) => each.id);

    expect(await listed('past')).toEqual([past]);
    expect(await listed('current')).toEqual([current]);
    expect(await listed('upcoming')).toEqual([upcoming]);
  });
});
