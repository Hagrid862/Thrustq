import type { INestApplication } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import {
  comment,
  issue,
  notification,
  rateLimitCounter,
  team,
  workspaceCounter,
  workspaceMember,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createDocumentComment,
  createIssue,
  createIssueTemplate,
  createLabel,
  createMilestone,
  createNotification,
  createProject,
  createProjectUpdate,
  createProjectUpdateComment,
  createSavedView,
  createWorkspaceMember,
} from '../test/factories.js';
import { as, createWorld, expectAbsent, pull, push, startApp, uuid7, type World } from './world.js';

// Several workspaces per person (#716): the new risk is a person who belongs to two workspaces and can see everything
// in both, so nothing but the workspace of the request may keep the two apart. Here `outsider`, the owner of
// workspace X, is made an owner of W too. Every request made in X then names a row of W, and W must neither change nor
// reach X. A token made for X must not reach W at all.

describe.runIf(hasTestDatabase)('several workspaces per person', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let world: World;
  /** The person in both. They joined X first. */
  let dual: string;
  let X: string;
  let W: string;
  /** Rows of X to hang the references on. */
  let own: {
    team: string;
    project: string;
    privateProject: string;
    issue: string;
    label: string;
    view: string;
  };
  /** Rows of W that the world doesn't name. */
  let other: { comment: string; groupLabel: string; notification: string; onlyUser: string };
  let secret: string;

  beforeAll(async () => {
    app = await startApp(database.url);
    const { db } = database;
    world = await createWorld(db, app);
    dual = world.people.outsider;
    W = world.workspaceId;
    X = world.otherWorkspaceId;
    await createWorkspaceMember(db, { workspaceId: W, userId: dual, role: 'owner' });

    const [foreignTeam] = await db.select().from(team).where(eq(team.workspaceId, X));
    if (!foreignTeam) throw new Error('workspace X has no team');
    const project = await createProject(db, { teamId: foreignTeam.id, access: 'public', prefix: 'MINE' });
    const privateProject = await createProject(db, { teamId: foreignTeam.id, access: 'private', prefix: 'OWN' });
    own = {
      team: foreignTeam.id,
      project: project.id,
      privateProject: privateProject.id,
      issue: (await createIssue(db, { projectId: project.id, creatorId: dual, title: 'Own issue' })).id,
      label: (await createLabel(db, { workspaceId: X, name: 'Own label' })).id,
      view: (await createSavedView(db, { userId: dual, workspaceId: X, scope: 'team', teamId: foreignTeam.id })).id,
    };
    // A milestone of X, so that the project has one of its own to be confused with.
    await createMilestone(db, { projectId: project.id, name: 'Own milestone' });

    const [note] = await db.select().from(comment).where(eq(comment.issueId, world.ids.issueP));
    if (!note) throw new Error('the open issue has no comment');
    other = {
      comment: note.id,
      groupLabel: (await createLabel(db, { workspaceId: W, name: 'Group zq-group', isGroup: true })).id,
      notification: (
        await createNotification(db, {
          issueId: world.ids.issueP,
          userId: dual,
          data: { note: 'zq-notification-dual' },
        })
      ).id,
      onlyUser: world.people.teamMember,
    };
    await db.delete(rateLimitCounter);
    secret = (await app.get(ApiTokenService).create(dual, { name: 'for X', scope: 'read_write', expiresInDays: 30 }, X))
      .secret;
  });
  afterAll(() => app?.close());

  const lastSeq = async (workspaceId: string) => {
    const [row] = await database.db
      .select()
      .from(workspaceCounter)
      .where(eq(workspaceCounter.workspaceId, workspaceId));
    return row?.lastSeq;
  };

  /** Ids of W's rows that must never be seen from X: every tracked one that isn't about the person in both. */
  const foreignIds = () => [
    W,
    ...world.rows
      .filter((row) => row.workspace === 'W' && row.id !== dual && row.entity !== 'user')
      .map((row) => row.id),
    other.comment,
    other.groupLabel,
    other.notification,
  ];
  const needles = () => [
    ...world.rows.filter((row) => row.workspace === 'W').flatMap((row) => row.needles),
    'zq-group',
    'zq-notification-dual',
  ];

  const expectNothingOfW = (text: string, why: string) => {
    for (const id of foreignIds()) expectAbsent(text, id, why);
    for (const needle of needles()) if (needle) expectAbsent(text, needle, why);
  };

  it('refuses every mutation pushed to X that names a row of W, and writes nothing there', async () => {
    const { ids } = world;
    const [group, user] = [other.groupLabel, other.onlyUser];
    const template = {
      name: 'Template',
      title: '',
      description: '',
      status: null,
      priority: null,
      estimate: null,
      assignee_id: null,
      label_ids: [],
      project_id: null,
      due_in_days: null,
      sub_issues: [],
      repeat: null,
    };
    const documentTemplate = { name: 'Planted', title: 'Planted', content: '', icon: null, color: null };
    const create = (args: Record<string, unknown>) => ({
      name: 'issue.create',
      args: { id: uuid7(), project_id: own.project, title: 'Planted', ...args },
    });
    const view = (args: Record<string, unknown>) => ({
      name: 'saved_view.create',
      args: { id: uuid7(), name: 'Planted', filters: {}, layout: 'list', ...args },
    });
    const mutations: { name: string; args: Record<string, unknown> }[] = [
      create({ project_id: ids.projectP }),
      create({ assignee_id: user }),
      create({ label_ids: [ids.labelId] }),
      create({ parent_id: ids.issueP }),
      create({ cycle_id: ids.cycleT }),
      { name: 'issue.set_title', args: { issue_id: ids.issueP, title: 'Planted' } },
      { name: 'issue.set_assignee', args: { issue_id: own.issue, assignee_id: user } },
      { name: 'issue.add_label', args: { issue_id: own.issue, label_id: ids.labelId } },
      { name: 'issue.set_parent', args: { issue_id: own.issue, parent_id: ids.issueP } },
      { name: 'issue.set_cycle', args: { issue_id: own.issue, cycle_id: ids.cycleT } },
      { name: 'issue.set_milestone', args: { issue_id: own.issue, milestone_id: ids.milestoneS } },
      { name: 'issue.move', args: { issue_id: own.issue, project_id: ids.projectP } },
      { name: 'issue.move', args: { issue_id: ids.issueP, project_id: own.project } },
      { name: 'issue_relation.add', args: { issue_id: own.issue, related_issue_id: ids.issueP, type: 'related' } },
      { name: 'comment.create', args: { id: uuid7(), issue_id: ids.issueP, body: 'Planted' } },
      { name: 'comment.create', args: { id: uuid7(), issue_id: own.issue, body: 'Planted', parent_id: other.comment } },
      { name: 'reaction.add', args: { id: uuid7(), issue_id: own.issue, comment_id: other.comment, emoji: '👍' } },
      { name: 'label.create', args: { id: uuid7(), name: 'Planted', color: 'red', parent_id: group } },
      { name: 'label.update', args: { label_id: ids.labelId, name: 'Planted' } },
      { name: 'label.merge', args: { label_id: own.label, into_label_id: ids.labelId } },
      { name: 'label.delete', args: { label_id: ids.labelId } },
      {
        name: 'team.create',
        args: {
          id: uuid7(),
          name: 'Planted under W',
          default_project: { id: uuid7(), prefix: 'PLA' },
          member_ids: [],
          parent_id: ids.teamT,
        },
      },
      {
        name: 'team.create',
        args: {
          id: uuid7(),
          name: 'Planted with a person of W',
          default_project: { id: uuid7(), prefix: 'PLB' },
          member_ids: [user],
        },
      },
      { name: 'team.set_parent', args: { team_id: own.team, parent_id: ids.teamT } },
      { name: 'team.rename', args: { team_id: ids.teamT, name: 'Planted' } },
      { name: 'team_member.add', args: { team_id: own.team, user_id: user } },
      { name: 'team_status.reorder', args: { team_id: ids.teamT, category: 'todo', ids: [ids.statusT] } },
      { name: 'cycle.rename', args: { cycle_id: ids.cycleT, name: 'Planted' } },
      { name: 'project.create', args: { id: uuid7(), team_id: ids.teamT, name: 'P', prefix: 'PLC', access: 'public' } },
      {
        name: 'project.create',
        args: { id: uuid7(), team_id: own.team, name: 'P', prefix: 'PLD', access: 'private', member_ids: [user] },
      },
      { name: 'project.rename', args: { project_id: ids.projectP, name: 'Planted' } },
      { name: 'project_member.add', args: { project_id: own.privateProject, user_id: user } },
      { name: 'project.set_overview', args: { project_id: own.project, lead_id: user } },
      { name: 'milestone.create', args: { id: uuid7(), project_id: ids.projectP, name: 'Planted' } },
      {
        name: 'project_update.create',
        args: { id: uuid7(), project_id: ids.projectP, health: 'on_track', body: 'Planted' },
      },
      { name: 'initiative.create', args: { id: uuid7(), name: 'Planted', owner_id: user } },
      { name: 'initiative.update', args: { initiative_id: ids.initiativeId, name: 'Planted' } },
      { name: 'initiative.add_project', args: { initiative_id: ids.initiativeId, project_id: own.project } },
      { name: 'document.subscribe', args: { document_id: ids.documentS } },
      { name: 'document_template.create', args: { ...documentTemplate, id: uuid7(), team_id: ids.teamT } },
      { name: 'document_template.update', args: { ...documentTemplate, template_id: ids.documentTemplateT } },
      { name: 'document_template.delete', args: { template_id: ids.documentTemplateT } },
      { name: 'issue_template.create', args: { ...template, id: uuid7(), team_id: ids.teamT } },
      { name: 'issue_template.create', args: { ...template, id: uuid7(), team_id: null, assignee_id: user } },
      { name: 'issue_template.create', args: { ...template, id: uuid7(), team_id: null, label_ids: [ids.labelId] } },
      {
        name: 'issue_template.create',
        args: { ...template, id: uuid7(), team_id: own.team, project_id: ids.projectP },
      },
      view({ scope: 'project', project_id: ids.projectP }),
      view({ scope: 'team', team_id: ids.teamT }),
      { name: 'saved_view.set_sharing', args: { saved_view_id: own.view, team_id: ids.teamT } },
      { name: 'favorite.add', args: { kind: 'issue', target_id: ids.issueP } },
      { name: 'issue.subscribe', args: { issue_id: ids.issueP } },
      { name: 'issue.set_reminder', args: { issue_id: ids.issueP, remind_at: '2099-01-01T00:00:00.000Z' } },
      { name: 'issue.snooze', args: { issue_id: ids.issueP, until: '2099-01-01T00:00:00.000Z' } },
      { name: 'issue.mark_duplicate', args: { issue_id: own.issue, duplicate_of_id: ids.issueP } },
      { name: 'team.set_triage', args: { team_id: ids.teamT, enabled: true } },
      { name: 'team.set_sla_rules', args: { team_id: ids.teamT, urgent: 1 } },
      { name: 'workspace_member.set_role', args: { user_id: user, role: 'admin' } },
      { name: 'workspace_member.remove', args: { user_id: user } },
    ];

    const before = await lastSeq(W);
    for (const mutation of mutations) {
      const [result] = await push(app, dual, X, [mutation]);
      const why = `${mutation.name} ${JSON.stringify(mutation.args)}`;
      expect(result?.status, why).toBe('rejected');
      // Refused for what it names, not for its shape.
      expect(JSON.stringify(result), why).not.toContain('validation_failed');
    }
    expect(await lastSeq(W)).toBe(before);
  });

  it('keeps a status of W off an issue of X, and leaves W’s notifications alone', async () => {
    const before = await lastSeq(W);
    // A status the team doesn't have falls back to the category, as for one deleted while offline.
    await push(app, dual, X, [
      { name: 'issue.set_status', args: { issue_id: own.issue, status: 'todo', status_id: world.ids.statusT } },
    ]);
    const [row] = await database.db.select().from(issue).where(eq(issue.id, own.issue));
    expect(row?.statusId).not.toBe(world.ids.statusT);
    // Whatever each answers, none of them reaches W's row.
    await push(app, dual, X, [
      { name: 'notification.mark_read', args: { notification_id: other.notification } },
      { name: 'notification.snooze', args: { notification_id: other.notification, until: '2099-01-01T00:00:00.000Z' } },
      { name: 'notification.delete', args: { notification_id: other.notification } },
      { name: 'notification.mark_all_read', args: {} },
      { name: 'notification.delete_all', args: { read_only: false, before: '2099-01-01T00:00:00.000Z' } },
      { name: 'assignment.mark_all_seen', args: {} },
    ]);
    const [note] = await database.db.select().from(notification).where(eq(notification.id, other.notification));
    expect(note).toMatchObject({ readAt: null, snoozedUntil: null });
    expect(await lastSeq(W)).toBe(before);
  });

  it('sends nothing of W in a pull of X', async () => {
    const answer = await pull(app, dual, X, null);
    expect(answer.status).toBe(200);
    expectNothingOfW(JSON.stringify(answer.body), 'the pull of X');
  });

  it('refuses a row of W to a settings request that names X', async () => {
    const http = as(app, dual);
    const inX = `workspace_id=${X}`;
    const invited = { emails: ['someone@example.test'], teamId: world.ids.teamT };
    expect((await http.post(`/api/invitations?${inX}`, invited)).status).toBe(404);
    expect((await http.post(`/api/invitations/link?${inX}`, { projectId: world.ids.projectP })).status).toBe(404);
    expect((await http.get(`/api/invitations?${inX}&teamId=${world.ids.teamT}`)).status).toBe(404);
    const hook = { url: 'https://example.test/hook', events: ['issue.created'], teamId: world.ids.teamT };
    expect((await http.post(`/api/webhooks?${inX}`, hook)).status).toBe(404);
    expect((await http.put(`/api/integrations/sentry?${inX}`, { projectId: world.ids.projectP })).status).toBe(404);
    for (const path of ['/api/invitations', '/api/webhooks', '/api/integrations/github', '/api/integrations/sentry']) {
      const answer = await http.get(`${path}?${inX}`);
      expect(answer.status, path).toBe(200);
      expectNothingOfW(answer.text, path);
    }
  });

  it('GET /api/notifications/unread: counts each workspace the person is in, for the browser alone', async () => {
    const answer = await as(app, dual).get('/api/notifications/unread');
    expect(answer.status).toBe(200);
    expect(answer.body.workspaces).toHaveLength(2);
    expect(answer.body.workspaces).toEqual(
      expect.arrayContaining([
        { workspace_id: X, unread: 0 },
        { workspace_id: W, unread: 1 },
      ]),
    );
    // A person of W alone is told nothing of X.
    const theirs = await as(app, world.people.nonMember).get('/api/notifications/unread');
    expect(theirs.body.workspaces.map((row: { workspace_id: string }) => row.workspace_id)).toEqual([W]);
    const token = await request(app.getHttpServer())
      .get('/api/notifications/unread')
      .set('Authorization', `Bearer ${secret}`);
    expect(token.status).toBe(403);
  });

  it('asks which workspace is meant, and takes only one the person is in', async () => {
    for (const path of ['/api/invitations', '/api/webhooks', '/api/integrations/github', '/api/integrations/sentry']) {
      expect((await as(app, dual).get(path)).status, path).toBe(400);
      // A person of W alone names X.
      expect((await as(app, world.people.nonMember).get(`${path}?workspace_id=${X}`)).status, path).toBe(404);
    }
  });

  describe('a token made for X', () => {
    const bearer = () => ({ Authorization: `Bearer ${secret}` });
    const get = (path: string) => request(app.getHttpServer()).get(path).set(bearer());

    it('names only X in GET /api/auth/me', async () => {
      const { body, text } = await get('/api/auth/me').expect(200);
      expect(body.workspaces.map((entry: { id: string }) => entry.id)).toEqual([X]);
      expect(body.workspace.id).toBe(X);
      expect(body.canCreateWorkspace).toBe(false);
      expectNothingOfW(text, 'me');
    });

    it('is 404 on every list of W', async () => {
      const lists = ['issues', 'teams', 'projects', 'cycles', 'members', 'labels', 'statuses', 'search?q=zq'];
      for (const list of lists) {
        const response = await get(`/api/workspaces/${W}/${list}`);
        expect(response.status, list).toBe(404);
        expectNothingOfW(response.text.replaceAll(W, ''), list);
      }
    });

    it('does not find an issue of W by its key or its ID, and changes none', async () => {
      const [row] = await database.db.select().from(issue).where(eq(issue.id, world.ids.issueP));
      const before = await lastSeq(W);
      for (const ref of [world.ids.issueP, `OPEN-${row?.number}`]) {
        for (const path of [ref, `${ref}/comments`, `${ref}/activity`]) {
          expect((await get(`/api/issues/${path}`)).status, path).toBe(404);
          expect((await get(`/api/issues/${path}?workspace_id=${W}`)).status, path).toBe(404);
        }
        const patched = await request(app.getHttpServer())
          .patch(`/api/issues/${ref}`)
          .set(bearer())
          .send({ title: 'Planted' });
        expect(patched.status, ref).toBe(404);
      }
      expect(await lastSeq(W)).toBe(before);
    });

    it('is 404 on a new issue or label in W', async () => {
      const before = await lastSeq(W);
      for (const [path, body] of [
        ['issues', { project_id: world.ids.projectP, title: 'Planted' }],
        ['labels', { name: 'Planted', color: 'red' }],
      ] as const) {
        const response = await request(app.getHttpServer())
          .post(`/api/workspaces/${W}/${path}`)
          .set(bearer())
          .send(body);
        expect(response.status, path).toBe(404);
      }
      expect(await lastSeq(W)).toBe(before);
    });

    it('reaches no row of W by its ID alone, though the person can (#713)', async () => {
      const { db } = database;
      const { ids } = world;
      const view = await createSavedView(db, { userId: dual, workspaceId: W });
      const template = await createIssueTemplate(db, { workspaceId: W, createdBy: dual });
      const milestone = await createMilestone(db, { projectId: ids.projectP });
      const update = await createProjectUpdate(db, { projectId: ids.projectP, authorId: dual });
      const updateComment = await createProjectUpdateComment(db, { projectUpdateId: update.id });
      const comment_ = await createDocumentComment(db, { documentId: ids.documentP, authorId: dual });
      const reads = [
        `projects/${ids.projectP}`,
        `projects/${ids.projectP}/milestones`,
        `projects/${ids.projectP}/updates`,
        `project-updates/${update.id}/comments`,
        `project-updates/${update.id}/reactions`,
        `cycles/${ids.cycleT}`,
        `documents/${ids.documentP}`,
        `documents/${ids.documentP}/comments`,
        `documents/${ids.documentP}/versions`,
        `documents/${ids.documentP}/attachments`,
        `views/${view.id}`,
        `templates/${template.id}`,
        `issues/${ids.issueP}/attachments`,
        `issues/${ids.issueP}/git-links`,
      ];
      const before = await lastSeq(W);
      for (const path of reads) {
        // The person sees it, so it is the token's workspace that refuses.
        expect((await as(app, dual).get(`/api/${path}`)).status, path).toBe(200);
        expect((await get(`/api/${path}`)).status, path).toBe(404);
      }
      const writes = [
        ['delete', `milestones/${milestone.id}`],
        ['delete', `project-updates/${update.id}`],
        ['delete', `project-update-comments/${updateComment.id}`],
        ['put', `project-updates/${update.id}/reactions/${encodeURIComponent('👍')}`],
        ['post', `cycles/${ids.cycleT}/end`],
        ['delete', `documents/${ids.documentP}`],
        ['put', `documents/${ids.documentP}/reactions/${encodeURIComponent('👍')}`],
        ['delete', `document-comments/${comment_.id}`],
        ['put', `document-comments/${comment_.id}/resolution`],
        ['delete', `views/${view.id}`],
        ['delete', `templates/${template.id}`],
        ['delete', `notifications/${other.notification}`],
        ['delete', `initiatives/${ids.initiativeId}`],
        ['delete', `issues/${ids.issueP}`],
        ['put', `issues/${ids.issueP}/archive`],
        ['put', `issues/${ids.issueP}/subscription`],
      ] as const;
      for (const [method, path] of writes) {
        const response = await request(app.getHttpServer())[method](`/api/${path}`).set(bearer());
        expect(response.status, `${method} ${path}`).toBe(404);
      }
      expect(await lastSeq(W)).toBe(before);
    });

    it('marks no notification of W', async () => {
      await request(app.getHttpServer())
        .post('/api/notifications/read')
        .set(bearer())
        .send({ ids: [other.notification] });
      await request(app.getHttpServer()).post('/api/notifications/read').set(bearer()).send({ all: true });
      const [note] = await database.db.select().from(notification).where(eq(notification.id, other.notification));
      expect(note?.readAt).toBeNull();
    });
  });

  // Last: it takes the second membership away again.
  it('keeps X working for someone removed from W, and nothing of W', async () => {
    await database.db
      .update(workspaceMember)
      .set({ removedAt: new Date() })
      .where(and(eq(workspaceMember.workspaceId, W), eq(workspaceMember.userId, dual)));
    expect((await pull(app, dual, W, null)).status).toBe(404);
    expect((await pull(app, dual, X, null)).status).toBe(200);
    expect((await as(app, dual).get(`/api/webhooks?workspace_id=${W}`)).status).toBe(404);
    // One workspace again: nothing needs to be named.
    expect((await as(app, dual).get('/api/webhooks')).status).toBe(200);
    const counts = await as(app, dual).get('/api/notifications/unread');
    expect(counts.body.workspaces).toEqual([{ workspace_id: X, unread: 0 }]);
  });
});
