import type { INestApplication } from '@nestjs/common';
import { searchResultSchema } from '@thrustq/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { startApp } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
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

// The filters typed with a search (`status:done`) and the look for typos, over HTTP: what they keep, and that neither
// shows anything of a project the caller can't see.

describe.runIf(hasTestDatabase)('search with filters and typos', () => {
  vi.setConfig({ testTimeout: 60_000 });
  const database = setupTestDatabase();
  let app: INestApplication;
  let workspaceId: string;
  const tokens = {} as Record<'owner' | 'member', string>;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    app = await startApp(database.url);
    const db = database.db;
    workspaceId = (await createWorkspace(db)).id;
    const owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    const teamId = (await createTeam(db, { workspaceId })).id;
    const zoe = await createUser(db, { name: 'Zoë Żak' });
    await createWorkspaceMember(db, { workspaceId, userId: zoe.id });
    await createTeamMember(db, { teamId, userId: zoe.id });
    const member = (await createTeamMember(db, { teamId })).userId;
    const web = await createProject(db, { teamId, prefix: 'WEB', name: 'Website' });
    const secret = await createProject(db, { teamId, prefix: 'SEC', name: 'Secret', access: 'private' });
    const bug = await createLabel(db, { workspaceId, name: 'Needs design' });
    const issues = [
      ['done', web.id, { title: 'Login page', status: 'done', assigneeId: zoe.id }],
      ['todo', web.id, { title: 'Login button', status: 'todo' }],
      ['labelled', web.id, { title: 'Signup form', description: 'the redirect loops' }],
      ['hidden', secret.id, { title: 'Login of the vault', description: 'redirect', status: 'done' }],
    ] as const;
    for (const [at, [name, projectId, values]] of issues.entries()) {
      const updatedAt = new Date(Date.UTC(2030, 0, at + 1));
      ids[name] = (await createIssue(db, { ...values, projectId, creatorId: owner, updatedAt })).id;
    }
    await createIssueLabel(db, { issueId: ids.labelled as string, labelId: bug.id });
    const service = app.get(ApiTokenService);
    for (const [who, userId] of [
      ['owner', owner],
      ['member', member],
    ] as const) {
      tokens[who] = (await service.create(userId, { name: who, scope: 'read', expiresInDays: 30 })).secret;
    }
  });
  afterAll(() => app?.close());

  const get = (q: string, who: 'owner' | 'member') =>
    request(app.getHttpServer())
      .get(`/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(q)}`)
      .set({ Authorization: `Bearer ${tokens[who]}` });

  async function search(q: string, who: 'owner' | 'member' = 'member') {
    const response = await get(q, who);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return searchResultSchema.parse(response.body).items;
  }
  const found = async (q: string, who?: 'owner' | 'member') => (await search(q, who)).map((hit) => hit.issue.id);

  it('narrows by status, person, label and project, with or without words', async () => {
    expect(await found('login status:done')).toEqual([ids.done]);
    expect(await found('status:todo,done login')).toEqual([ids.todo, ids.done]);
    expect(await found('login assignee:zak')).toEqual([ids.done]);
    expect(await found('login assignee:none')).toEqual([ids.todo]);
    expect(await found('label:"needs design"')).toEqual([ids.labelled]);
    expect(await found('project:web')).toEqual([ids.labelled, ids.todo, ids.done]);
    expect(await found('WEB-1 status:todo')).toEqual([]);
    expect(await found('login assignee:nobody')).toEqual([]);
  });

  it('finds words with a typo, and says where they are in the title', async () => {
    const [first] = await search('lgoin pgae');
    expect(first?.issue.id).toBe(ids.done);
    expect(first?.title_ranges).toEqual([
      { start: 0, end: 5 },
      { start: 6, end: 10 },
    ]);
    const [text] = await search('redirct');
    expect(text?.issue.id).toBe(ids.labelled);
    expect(text?.match).toMatchObject({ field: 'description', ranges: [{ start: 4, end: 12 }] });
    expect(await found('lgoin status:todo')).toEqual([ids.todo]);
  });

  it('shows nothing of a private project: not by its name, a filter or a typo', async () => {
    expect(await found('project:secret')).toEqual([]);
    expect(await found('project:sec')).toEqual([]);
    expect(await found('status:done')).toEqual([ids.done]);
    expect(await found('vualt')).toEqual([]);
    expect(await found('vualt', 'owner')).toEqual([ids.hidden]);
    expect(await found('project:secret', 'owner')).toEqual([ids.hidden]);
  });

  it('counts the words of a search without its filters', async () => {
    const words = 'a b c d e f g h';
    expect((await get(`${words} status:done`, 'member')).status).toBe(200);
    expect((await get(`${words} i`, 'member')).status).toBe(400);
  });
});
