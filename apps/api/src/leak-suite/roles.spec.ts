import type { INestApplication } from '@nestjs/common';
import { currentPictureSchema, type WorkspaceRole } from '@thrustq/shared';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { ApiTokenService } from '../auth/api-token.service.js';
import type { Transaction } from '../database/database.js';
import {
  initiative,
  issueTemplate,
  projectMember,
  rateLimitCounter,
  teamMember,
  user,
  workspace,
  workspaceMember,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createDocument,
  createDocumentComment,
  createInitiative,
  createInitiativeProject,
  createInitiativeUpdate,
  createIssue,
  createIssueTemplate,
  createLabel,
  createPageNotification,
  createPageSubscription,
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { pngBytes } from '../test/pictures.js';
import { as, heldOf, NOTHING, pull, push, startApp, uuid7 } from './world.js';

// Who the roles, public teams and sub-teams of #715 let see and change what (docs/architecture/permissions.md), through
// the real HTTP API. One workspace:
//
//   owner     in no team          G  private: the guest and `teammate`
//   admin     in no team          K  private: `insider`;   KS private sub-team of K: `insider`
//   member    in no team          O  public:  `insider`, with a public and a private project (`insider`)
//   teammate  in G                OS private sub-team of O: `insider`
//   insider   in K, KS, O, OS
//   guest     in G
//
// Names and titles of what somebody may be kept from start with `zq-`.

type Person = 'owner' | 'admin' | 'member' | 'teammate' | 'insider' | 'guest';
const PEOPLE: readonly Person[] = ['owner', 'admin', 'member', 'teammate', 'insider', 'guest'];

/** The places issues are in: a project each, by the name its issue carries. */
type Place = 'g' | 'k' | 'ks' | 'o' | 'oprivate' | 'os';
const PLACES: readonly Place[] = ['g', 'k', 'ks', 'o', 'oprivate', 'os'];

/** Who sees each place's issue. */
const SEES: Record<Place, readonly Person[]> = {
  g: ['owner', 'teammate', 'guest'],
  k: ['owner', 'insider'],
  ks: ['owner', 'insider'],
  o: ['owner', 'admin', 'member', 'teammate', 'insider'],
  oprivate: ['owner', 'insider'],
  os: ['owner', 'insider'],
};

const ROLES: Record<Person, WorkspaceRole> = {
  owner: 'owner',
  admin: 'admin',
  member: 'member',
  teammate: 'member',
  insider: 'member',
  guest: 'guest',
};

const title = (place: Place) => `zq-${place}-title shared-word`;

describe.runIf(hasTestDatabase)('leak suite: roles, public teams and sub-teams', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let workspaceId: string;
  const people = {} as Record<Person, string>;
  const teams = { g: '', k: '', ks: '', o: '', os: '' };
  const projects = {} as Record<Place, string>;
  const issues = {} as Record<Place, string>;
  let labelId: string;
  const goal = { id: '', reportId: '' };
  /** A document of the workspace with a comment, one of team G and one of team O. */
  const docs = { workspace: '', comment: '', g: '', o: '' };
  const GOAL_ENTITIES = ['initiative', 'initiative_project', 'initiative_update'];

  const who = (person: Person) => as(app, people[person]);
  const base = () => `/api/workspaces/${workspaceId}`;
  const seen = (person: Person) => PLACES.filter((place) => SEES[place].includes(person));
  /** No needle of a place the person may not see is in `body`. */
  const expectNoLeak = (body: unknown, person: Person, what: string) => {
    const text = JSON.stringify(body);
    for (const place of PLACES) {
      if (SEES[place].includes(person)) continue;
      expect(text.includes(`zq-${place}-`), `${what}: ${person} got something of ${place}`).toBe(false);
    }
  };
  const one = async (person: Person, name: string, args: Record<string, unknown>) => {
    const [result] = await push(app, people[person], workspaceId, [{ name, args }]);
    return result;
  };
  const applied = async (person: Person, name: string, args: Record<string, unknown>) =>
    expect(await one(person, name, args), `${person}: ${name}`).toMatchObject({ status: 'applied' });
  const refused = async (person: Person, name: string, args: Record<string, unknown>, code: string) =>
    expect(await one(person, name, args), `${person}: ${name}`).toMatchObject({ status: 'rejected', code });

  beforeAll(async () => {
    app = await startApp(database.url);
    const db = database.db;
    workspaceId = (await createWorkspace(db)).id;
    for (const person of PEOPLE) {
      people[person] = (await createWorkspaceMember(db, { workspaceId, role: ROLES[person] })).userId;
    }
    const team = async (name: string, access: 'public' | 'private', members: Person[], parentId?: string) => {
      const made = await createTeam(db, { workspaceId, name: `zq-${name}-team`, access, parentId: parentId ?? null });
      for (const person of members) await createTeamMember(db, { teamId: made.id, userId: people[person] });
      return made;
    };
    const g = await team('g', 'private', ['guest', 'teammate']);
    const k = await team('k', 'private', ['insider']);
    const ks = await team('ks', 'private', ['insider'], k.id);
    const o = await team('o', 'public', ['insider']);
    const os = await team('os', 'private', ['insider'], o.id);
    Object.assign(teams, { g: g.id, k: k.id, ks: ks.id, o: o.id, os: os.id });
    const inTeam = async (place: Place, teamId: string, access: 'public' | 'private' = 'public') =>
      (await createProject(db, { teamId, access, name: `zq-${place}-project` })).id;
    projects.g = await inTeam('g', g.id);
    projects.k = await inTeam('k', k.id);
    projects.ks = await inTeam('ks', ks.id);
    projects.o = await inTeam('o', o.id);
    projects.oprivate = await inTeam('oprivate', o.id, 'private');
    projects.os = await inTeam('os', os.id);
    await createProjectMember(db, { projectId: projects.oprivate, userId: people.insider });
    for (const place of PLACES) {
      issues[place] = (
        await createIssue(db, { projectId: projects[place], creatorId: people.owner, title: title(place) })
      ).id;
    }
    labelId = (await createLabel(db, { workspaceId, name: 'shared-label' })).id;
    await createIssueTemplate(db, { workspaceId, createdBy: people.owner, name: 'zq-workspace-template' });
    const doc = async (name: string, teamId: string | null) =>
      (await createDocument(db, { workspaceId, creatorId: people.owner, teamId, title: `zq-${name}-document` })).id;
    docs.workspace = await doc('workspace', null);
    docs.g = await doc('g', g.id);
    docs.o = await doc('o', o.id);
    docs.comment = (
      await createDocumentComment(db, { documentId: docs.workspace, body: 'zq-workspace-doc-comment' })
    ).id;
    const made = await createInitiative(db, { workspaceId, creatorId: people.owner, name: 'zq-goal-name' });
    goal.id = made.id;
    // Of the guest's own project too: they learn of the goal through neither.
    for (const place of ['g', 'o'] as const) {
      await createInitiativeProject(db, { initiativeId: made.id, projectId: projects[place] });
    }
    const report = { initiativeId: made.id, authorId: people.owner, body: 'zq-goal-update' };
    goal.reportId = (await createInitiativeUpdate(db, report)).id;
    // What following the initiative and a workspace document left behind (#810), for a member and for a guest, who
    // was once a member.
    for (const person of ['member', 'guest'] as const) {
      for (const subject of [{ initiativeId: made.id }, { documentId: docs.workspace }]) {
        const about = { userId: people[person], workspaceId, ...subject };
        await createPageNotification(db, about);
        await createPageSubscription(db, about);
      }
    }
  });
  afterAll(() => app?.close());

  describe('POST /api/sync/pull', () => {
    it.each(PEOPLE)('gives %s the issues and projects of what they see, and nothing of the rest', async (person) => {
      const answer = await pull(app, people[person], workspaceId, null);
      expect(answer.status).toBe(200);
      const upserts = answer.parsed?.changes ?? [];
      const ids = (entity: string) => upserts.filter((c) => c.entity === entity).map((c) => c.id);
      expect(ids('issue').sort()).toEqual(
        seen(person)
          .map((place) => issues[place])
          .sort(),
      );
      expectNoLeak(answer.body, person, 'first sync');
    });

    it('gives a guest only the people who can see a team of theirs, and no workspace template', async () => {
      const answer = await pull(app, people.guest, workspaceId, null);
      const upserts = answer.parsed?.changes ?? [];
      const users = upserts.filter((c) => c.entity === 'user').map((c) => c.id);
      expect(users.sort()).toEqual([people.guest, people.teammate, people.owner].sort());
      expect(upserts.filter((c) => c.entity === 'workspace_member')).toHaveLength(3);
      expect(JSON.stringify(answer.body)).not.toContain('zq-workspace-template');
      const other = await pull(app, people.member, workspaceId, null);
      expect(other.parsed?.changes.filter((c) => c.entity === 'user')).toHaveLength(PEOPLE.length);
      expect(JSON.stringify(other.body)).toContain('zq-workspace-template');
      expect(JSON.stringify(other.body)).toContain('zq-workspace-document');
      expect(JSON.stringify(other.body)).toContain('zq-workspace-doc-comment');
    });

    it('gives a guest the documents of their team, and none of the workspace or a public team', async () => {
      const answer = await pull(app, people.guest, workspaceId, null);
      const ids = (entity: string) => answer.parsed?.changes.filter((c) => c.entity === entity).map((c) => c.id);
      expect(ids('document')).toEqual([docs.g]);
      expect(ids('document_comment')).toEqual([]);
    });

    it('gives a guest no notification or subscription of an initiative or a workspace document', async () => {
      for (const [person, count] of [
        ['member', 2],
        ['guest', 0],
      ] as const) {
        const answer = await pull(app, people[person], workspaceId, null);
        const of = (entity: string) => answer.parsed?.changes.filter((c) => c.entity === entity);
        expect(of('page_notification')).toHaveLength(count);
        expect(of('page_subscription')).toHaveLength(count);
      }
    });
  });

  describe('the issue API', () => {
    it.each(PEOPLE)(
      'GET /api/workspaces/{workspaceId}/issues and search give %s only what they see',
      async (person) => {
        for (const path of ['/issues?limit=100', '/search?q=shared-word']) {
          const response = await who(person).get(`${base()}${path}`).expect(200);
          expectNoLeak(response.body, person, path);
          const text = JSON.stringify(response.body);
          for (const place of seen(person)) expect(text, `${path}: ${place}`).toContain(`zq-${place}-title`);
        }
      },
    );

    it.each(PEOPLE)('reads an issue, its comments and its Activity only where %s sees it', async (person) => {
      for (const place of PLACES) {
        for (const suffix of ['', '/comments', '/activity']) {
          const response = await who(person).get(`/api/issues/${issues[place]}${suffix}`);
          expect(response.status, `${place}${suffix}`).toBe(SEES[place].includes(person) ? 200 : 404);
        }
      }
    });

    it.each(PEOPLE)('lists for %s only the teams and projects they see', async (person) => {
      for (const path of ['/teams', '/projects', '/cycles', '/statuses']) {
        const response = await who(person).get(`${base()}${path}`).expect(200);
        expectNoLeak(response.body, person, path);
      }
    });

    it('lists for a guest only the people they may know of', async () => {
      const members = await who('guest').get(`${base()}/members`).expect(200);
      expect(members.body.members.map((item: { user_id: string }) => item.user_id).sort()).toEqual(
        [people.guest, people.teammate, people.owner].sort(),
      );
      await who('guest').get(`${base()}/labels`).expect(200);
    });

    it('gives a guest’s token what the guest sees, and no more', async () => {
      const { secret } = await app.get(ApiTokenService).create(people.guest, {
        name: 'guest token',
        scope: 'read_write',
        expiresInDays: 30,
      });
      await database.db.delete(rateLimitCounter);
      const call = (method: 'get' | 'post', path: string) =>
        request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${secret}`);
      const listed = await call('get', `${base()}/issues?limit=100`).expect(200);
      expectNoLeak(listed.body, 'guest', 'token list');
      await call('get', `/api/issues/${issues.o}`).expect(404);
      await call('post', `${base()}/issues`).send({ project_id: projects.o, title: 'planted' }).expect(404);
      await call('post', `${base()}/labels`).send({ name: 'planted', color: 'red' }).expect(403);
    });
  });

  describe('POST /api/sync/push: writing', () => {
    const newIssue = (place: Place) => ({ id: uuid7(), project_id: projects[place], title: title(place) });

    it('lets a person create issues only where they see the project', async () => {
      for (const person of PEOPLE) {
        for (const place of PLACES) {
          const args = newIssue(place);
          if (SEES[place].includes(person)) await applied(person, 'issue.create', args);
          else await refused(person, 'issue.create', args, 'not_found');
        }
      }
    });

    it('lets everyone but a guest work with labels, and only owners and admins delete one', async () => {
      const label = () => ({ id: uuid7(), name: `label ${uuid7().slice(-6)}`, color: 'red' });
      await refused('guest', 'label.create', label(), 'forbidden');
      await refused('guest', 'label.update', { label_id: labelId, name: 'renamed' }, 'forbidden');
      const made = label();
      await applied('member', 'label.create', made);
      await refused('member', 'label.delete', { label_id: made.id }, 'forbidden');
      await refused('guest', 'label.delete', { label_id: made.id }, 'forbidden');
      await applied('admin', 'label.delete', { label_id: made.id });
    });

    it('lets nobody but owners and admins manage a team, and an admin only one they see', async () => {
      await refused('member', 'team.rename', { team_id: teams.o, name: 'x' }, 'forbidden');
      await refused('guest', 'team.rename', { team_id: teams.g, name: 'x' }, 'forbidden');
      await refused('guest', 'team.rename', { team_id: teams.o, name: 'x' }, 'not_found');
      for (const team of [teams.g, teams.k, teams.ks, teams.os]) {
        await refused('admin', 'team.rename', { team_id: team, name: 'x' }, 'not_found');
        await refused('admin', 'team_member.add', { team_id: team, user_id: people.admin }, 'not_found');
        await refused('admin', 'team.set_access', { team_id: team, access: 'public' }, 'not_found');
        await refused('admin', 'team.join', { team_id: team }, 'not_found');
      }
      await applied('admin', 'team.rename', { team_id: teams.o, name: 'zq-o-team' });
      await refused('admin', 'project.set_access', { project_id: projects.oprivate, access: 'public' }, 'not_found');
      await refused(
        'admin',
        'project_member.add',
        { project_id: projects.oprivate, user_id: people.admin },
        'not_found',
      );
    });

    it('lets a member join and leave a public team, and nobody but the owner join a private one', async () => {
      await refused('member', 'team.join', { team_id: teams.k }, 'not_found');
      await refused('member', 'team.join', { team_id: teams.os }, 'not_found');
      await refused('guest', 'team.join', { team_id: teams.o }, 'not_found');
      await applied('member', 'team.join', { team_id: teams.o });
      await applied('member', 'team.leave', { team_id: teams.o });
      // Leaving a public team takes nothing away from someone who is not a guest.
      await who('member').get(`/api/issues/${issues.o}`).expect(200);
      await refused('member', 'team.leave', { team_id: teams.k }, 'not_found');
    });

    it('keeps a public team’s sub-team private until it is made public, and a private team’s always', async () => {
      await refused('owner', 'team.set_access', { team_id: teams.ks, access: 'public' }, 'invalid_team');
      await refused('owner', 'team.set_parent', { team_id: teams.o, parent_id: teams.k }, 'invalid_team');
      await refused('owner', 'team.set_parent', { team_id: teams.g, parent_id: teams.ks }, 'invalid_team');
      await refused('owner', 'team.set_parent', { team_id: teams.k, parent_id: teams.g }, 'invalid_team');
      await refused('admin', 'team.set_parent', { team_id: teams.o, parent_id: teams.k }, 'not_found');
    });

    it('gives an admin no way to more than a member sees, and no hand on an owner', async () => {
      await refused('admin', 'workspace_member.set_role', { user_id: people.admin, role: 'owner' }, 'forbidden');
      await refused('admin', 'workspace_member.set_role', { user_id: people.member, role: 'owner' }, 'forbidden');
      await refused('admin', 'workspace_member.set_role', { user_id: people.owner, role: 'member' }, 'forbidden');
      await refused('admin', 'workspace_member.remove', { user_id: people.owner }, 'forbidden');
      for (const person of ['member', 'guest'] as const) {
        await refused(person, 'workspace_member.set_role', { user_id: people[person], role: 'admin' }, 'forbidden');
        await refused(person, 'workspace_member.remove', { user_id: people.teammate }, 'forbidden');
        await refused(
          person,
          'team.create',
          { id: uuid7(), name: 'x', default_project: { id: uuid7(), prefix: 'NOPE' }, member_ids: [] },
          'forbidden',
        );
      }
      for (const person of ['admin', 'member', 'guest'] as const) {
        const name = 'x';
        await refused(person, 'workspace.delete', { name }, 'forbidden');
        await refused(person, 'workspace.restore', {}, 'forbidden');
      }
    });
  });

  describe('REST routes of owners and admins', () => {
    let webhookId: string;
    beforeAll(async () => {
      const made = await who('owner')
        .post('/api/webhooks', { url: 'https://hooks.example.test/zq-hook', events: ['issue.created'] })
        .expect(201);
      webhookId = made.body.webhook.id;
    });

    it('keeps GET /api/workspaces/{workspaceId}/export, the webhooks and the integrations to owners', async () => {
      for (const person of ['admin', 'member', 'guest'] as const) {
        const calls = [
          who(person).get(`${base()}/export`),
          who(person).get('/api/webhooks'),
          who(person).post('/api/webhooks', { url: 'https://hooks.example.test/x', events: ['issue.created'] }),
          who(person).patch(`/api/webhooks/${webhookId}`, { enabled: false }),
          who(person).delete(`/api/webhooks/${webhookId}`),
          who(person).post(`/api/webhooks/${webhookId}/rotate-secret`),
          who(person).get(`/api/webhooks/${webhookId}/deliveries`),
          who(person).post(`/api/webhooks/${webhookId}/ping`),
          who(person).post(`/api/webhooks/${webhookId}/take-over`),
          who(person).get('/api/integrations/github'),
          who(person).post('/api/integrations/github'),
          who(person).get('/api/integrations/sentry'),
          who(person).put('/api/integrations/sentry', { projectId: projects.g, clientSecret: 'zq-client-secret' }),
          who(person).put('/api/git/settings', { branchFormat: 'x/{key}' }),
          who(person).get(`/api/teams/${teams.g}/git-automation`),
        ];
        for (const [index, response] of (await Promise.all(calls)).entries()) {
          expect([403, 404], `${person}: call ${index}`).toContain(response.status);
        }
      }
    });

    it('lets an admin add a status to a team they see, and nobody below one', async () => {
      const add = (person: Person, teamId: string, category = 'todo') =>
        who(person).post(`${base()}/teams/${teamId}/statuses`, { name: `zq-${uuid7().slice(-8)}`, category });
      await add('admin', teams.o).expect(201);
      await add('admin', teams.k).expect(404);
      await add('admin', teams.o, 'triage').expect(400);
      await add('member', teams.o).expect(403);
      await add('guest', teams.g).expect(403);
    });

    it('answers the impact dry runs to an admin with only what they see, and never to a member or a guest', async () => {
      const removal = `${base()}/members/${people.insider}/removal-impact`;
      const own = await who('owner').get(removal).expect(200);
      const admins = await who('admin').get(removal).expect(200);
      expect(own.body.lostProjects).toBeGreaterThan(admins.body.lostProjects);
      expectNoLeak(admins.body, 'admin', 'removal impact');
      await who('member').get(removal).expect(403);
      await who('guest').get(removal).expect(403);
      await who('admin').get(`${base()}/members/${people.owner}/removal-impact`).expect(403);
      await who('admin').get(`/api/teams/${teams.k}/members/${people.insider}/removal-impact`).expect(404);
      await who('admin').get(`/api/projects/${projects.oprivate}/members/${people.insider}/removal-impact`).expect(404);
      await who('admin').post(`/api/projects/${projects.oprivate}/access-impact`, { access: 'public' }).expect(404);
    });

    it('lets an admin invite to what they see and no owner, and shows them no invitation to the rest', async () => {
      const invite = (person: Person, body: Record<string, unknown>) =>
        who(person).post('/api/invitations', { emails: [`${uuid7().slice(-8)}@example.test`], ...body });
      const hidden = await invite('owner', { teamId: teams.k }).expect(201);
      await invite('admin', { teamId: teams.o }).expect(201);
      await invite('admin', { teamId: teams.o, role: 'guest' }).expect(201);
      await invite('admin', { teamId: teams.o, role: 'owner' }).expect(403);
      await invite('admin', { teamId: teams.k }).expect(404);
      await invite('admin', { teamId: teams.os }).expect(404);
      await invite('admin', { projectId: projects.oprivate }).expect(404);
      await invite('member', { teamId: teams.o }).expect(403);
      await invite('guest', { teamId: teams.g }).expect(403);
      await invite('owner', { role: 'guest' }).expect(400);
      const listed = await who('admin').get('/api/invitations').expect(200);
      expect(JSON.stringify(listed.body)).not.toContain(hidden.body.results[0].invitation.id);
      await who('admin').delete(`/api/invitations/${hidden.body.results[0].invitation.id}`).expect(404);
      await who('member').get('/api/invitations').expect(403);
      await who('guest').get('/api/invitations').expect(403);
    });
  });

  describe('GET /api/pictures/{pictureId}', () => {
    it('shows a guest the avatars of the people they may know of, and no other', async () => {
      const upload = async (person: Person) => {
        const response = await request(app.getHttpServer())
          .put('/api/me/avatar')
          .set('Content-Type', 'image/png')
          .set(TEST_USER_HEADER, people[person])
          .send(pngBytes())
          .expect(200);
        return currentPictureSchema.parse(response.body).pictureId as string;
      };
      const teammate = await upload('teammate');
      const stranger = await upload('member');
      await who('guest').get(`/api/pictures/${teammate}`).expect(200);
      await who('guest').get(`/api/pictures/${stranger}`).expect(404);
      await who('member').get(`/api/pictures/${teammate}`).expect(200);
    });
  });

  describe('what a change of roles must not open', () => {
    /** Holds what `lock` takes while the push starts and waits, then commits and returns the push's answer. */
    const whileLocked = async <T>(lock: (tx: Transaction) => PromiseLike<unknown>, start: () => Promise<T>) => {
      let running: Promise<T> | undefined;
      await database.db.transaction(async (tx) => {
        await lock(tx);
        running = start();
        await expect
          .poll(async () => {
            const { rows } = await database.db.execute(
              sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
            );
            return rows.length;
          })
          .toBe(1);
      });
      return running as Promise<T>;
    };
    const membership = (person: Person) =>
      and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, people[person]));
    const inTeam = async (person: Person, teamId: string) =>
      (
        await database.db
          .select()
          .from(teamMember)
          .where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, people[person])))
      ).length > 0;

    it('adds an admin to the team they create, which they would not see otherwise', async () => {
      const id = uuid7();
      await applied('admin', 'team.create', {
        id,
        name: 'made-by-admin',
        default_project: { id: uuid7(), prefix: 'ADM' },
        member_ids: [],
      });
      expect(await inTeam('admin', id)).toBe(true);
      const ownersId = uuid7();
      await applied('owner', 'team.create', {
        id: ownersId,
        name: 'made-by-owner',
        default_project: { id: uuid7(), prefix: 'OWN' },
        member_ids: [],
      });
      expect(await inTeam('owner', ownersId)).toBe(false);
    });

    it('keeps an admin on the private project they create, and refuses one of a team they are not in', async () => {
      const args = (teamId: string, prefix: string) => ({
        id: uuid7(),
        team_id: teamId,
        name: prefix,
        prefix,
        access: 'private',
        member_ids: [],
      });
      await refused('admin', 'project.create', args(teams.o, 'NOTIN'), 'membership_invalid');
      await applied('admin', 'team.join', { team_id: teams.o });
      const made = args(teams.o, 'MINE');
      await applied('admin', 'project.create', made);
      const members = await database.db.select().from(projectMember).where(eq(projectMember.projectId, made.id));
      expect(members.map((row) => row.userId)).toEqual([people.admin]);
      await applied('admin', 'team.leave', { team_id: teams.o });
    });

    it('adds a member who is invited to a public team they are not in', async () => {
      const [row] = await database.db.select({ email: user.email }).from(user).where(eq(user.id, people.member));
      const answer = await who('owner')
        .post('/api/invitations', { emails: [row?.email], teamId: teams.o })
        .expect(201);
      expect(answer.body.results).toMatchObject([{ status: 'in_workspace' }]);
    });

    it('lets no admin take over or read a pending owner invitation', async () => {
      const email = `zq-owner-invite-${uuid7().slice(-8)}@example.test`;
      const made = await who('owner')
        .post('/api/invitations', { emails: [email], role: 'owner' })
        .expect(201);
      for (const role of ['member', 'admin', undefined]) {
        await who('admin')
          .post('/api/invitations', { emails: [email], ...(role ? { role } : {}) })
          .expect(403);
      }
      const listed = await who('admin').get('/api/invitations').expect(200);
      expect(JSON.stringify(listed.body)).not.toContain(email);
      const owners = await who('owner').get('/api/invitations').expect(200);
      expect(JSON.stringify(owners.body)).toContain(email);
      await who('owner').delete(`/api/invitations/${made.body.results[0].invitation.id}`).expect(200);
    });

    it('answers a guest about a workspace template as one that does not exist', async () => {
      const [template] = await database.db
        .select({ id: issueTemplate.id })
        .from(issueTemplate)
        .where(eq(issueTemplate.workspaceId, workspaceId));
      await refused('guest', 'issue_template.delete', { template_id: template?.id }, 'not_found');
      await refused('member', 'issue_template.delete', { template_id: template?.id }, 'forbidden');
    });

    it('answers a guest about a document of the workspace as one that does not exist', async () => {
      const { workspace: id, comment } = docs;
      await refused('guest', 'document.create', { id: uuid7(), title: 'x' }, 'not_found');
      await refused('guest', 'document.set_title', { document_id: id, title: 'x', base_title: 'y' }, 'not_found');
      await refused('guest', 'document.delete', { document_id: id }, 'not_found');
      await refused('guest', 'document_comment.create', { id: uuid7(), document_id: id, body: 'x' }, 'not_found');
      await refused(
        'guest',
        'document_comment.react',
        { document_comment_id: comment, emoji: '👍', reacted: true },
        'not_found',
      );
      await refused('guest', 'favorite.add', { kind: 'document', target_id: id }, 'not_found');
      await refused(
        'guest',
        'document.move',
        { document_id: docs.g, team_id: null, project_id: null, parent_id: null },
        'not_found',
      );
      await who('guest').get(`/api/documents/${id}/versions`).expect(404);
      await who('guest').get(`/api/documents/${docs.o}/versions`).expect(404);
      await who('member').get(`/api/documents/${id}/versions`).expect(200);
      await applied('guest', 'document.set_appearance', { document_id: docs.g, color: 'red' });
    });

    it('lists no deleted document of the workspace in a guest’s trash', async () => {
      const id = uuid7();
      await applied('member', 'document.create', { id, title: 'zq-workspace-trashed' });
      await applied('member', 'document.delete', { document_id: id });
      const listed = async (person: Person) =>
        JSON.stringify((await who(person).get(`${base()}/documents/trash`).expect(200)).body);
      expect(await listed('guest')).not.toContain('zq-workspace-trashed');
      expect(await listed('member')).toContain('zq-workspace-trashed');
      await refused('guest', 'document.restore', { document_id: id }, 'not_found');
    });

    it('shows a guest no initiative, and lets them change none', async () => {
      const answer = await pull(app, people.guest, workspaceId, null);
      expect(answer.parsed?.changes.filter((c) => GOAL_ENTITIES.includes(c.entity))).toEqual([]);
      expect(JSON.stringify(answer.body)).not.toContain('zq-goal');
      const create = { id: uuid7(), name: 'x' };
      await refused('guest', 'initiative.create', create, 'forbidden');
      const of = { initiative_id: goal.id };
      await refused('guest', 'initiative.update', { ...of, name: 'x' }, 'not_found');
      await refused('guest', 'initiative.delete', of, 'not_found');
      await refused('guest', 'initiative.add_project', { ...of, project_id: projects.g }, 'not_found');
      await refused('guest', 'initiative.remove_project', { ...of, project_id: projects.g }, 'not_found');
      const post = { id: uuid7(), ...of, health: 'on_track', body: 'x' };
      await refused('guest', 'initiative_update.create', post, 'not_found');
      const report = { initiative_update_id: goal.reportId };
      await refused('guest', 'initiative_update.edit', { ...report, body: 'x' }, 'not_found');
      await refused('guest', 'initiative_update.delete', report, 'not_found');
      await refused('owner', 'initiative.update', { ...of, owner_id: people.guest }, 'membership_invalid');
    });

    it('lets an admin, not a member, delete another person’s initiative and update', async () => {
      const id = uuid7();
      const reportId = uuid7();
      await applied('owner', 'initiative.create', { id, name: 'other' });
      await applied('owner', 'initiative_update.create', {
        id: reportId,
        initiative_id: id,
        health: 'at_risk',
        body: 'b',
      });
      await refused('member', 'initiative_update.delete', { initiative_update_id: reportId }, 'forbidden');
      await refused('member', 'initiative.delete', { initiative_id: id }, 'forbidden');
      await applied('admin', 'initiative_update.delete', { initiative_update_id: reportId });
      await applied('admin', 'initiative.delete', { initiative_id: id });
    });

    it('does not let an owner who is demoted while their change waits still make an owner', async () => {
      await database.db.update(workspaceMember).set({ role: 'owner' }).where(membership('teammate'));
      const result = await whileLocked(
        async (tx) => {
          await tx.select().from(workspace).where(eq(workspace.id, workspaceId)).for('no key update');
          await tx.update(workspaceMember).set({ role: 'admin' }).where(membership('teammate'));
        },
        () => one('teammate', 'workspace_member.set_role', { user_id: people.member, role: 'owner' }),
      );
      expect(result).toMatchObject({ status: 'rejected', code: 'forbidden' });
      const [row] = await database.db
        .select({ role: workspaceMember.role })
        .from(workspaceMember)
        .where(membership('member'));
      expect(row?.role).toBe('member');
      await database.db.update(workspaceMember).set({ role: 'member' }).where(membership('teammate'));
    });

    it('does not let someone who is made a guest while joining a public team get in', async () => {
      const result = await whileLocked(
        async (tx) => {
          await tx.update(workspaceMember).set({ role: 'guest' }).where(membership('member'));
        },
        () => one('member', 'team.join', { team_id: teams.o }),
      );
      expect(result).toMatchObject({ status: 'rejected', code: 'not_found' });
      expect(await inTeam('member', teams.o)).toBe(false);
      await database.db.update(workspaceMember).set({ role: 'member' }).where(membership('member'));
    });
  });

  // Last: these change who is who.
  describe('a role or a team changes under a copy that is up to date', () => {
    const fresh = async (person: Person) => {
      const answer = await pull(app, people[person], workspaceId, null);
      return { answer, cursor: answer.parsed?.cursor ?? '', held: heldOf(answer) };
    };

    it('resets a guest’s copy when the people they may know of could change', async () => {
      const before = await fresh('guest');
      await applied('owner', 'team_member.add', { team_id: teams.g, user_id: people.member });
      const after = await pull(app, people.guest, workspaceId, before.cursor, before.held);
      expect(after.body).toMatchObject({ type: 'reset' });
      await applied('owner', 'team_member.remove', { team_id: teams.g, user_id: people.member });
    });

    it('takes a document from a guest’s copy when it moves to the workspace', async () => {
      const id = uuid7();
      await applied('owner', 'document.create', { id, title: 'zq-g-moving', team_id: teams.g });
      const before = await fresh('guest');
      await applied('owner', 'document.move', { document_id: id, team_id: null, project_id: null, parent_id: null });
      const after = await pull(app, people.guest, workspaceId, before.cursor, before.held);
      expect(after.parsed?.changes).toContainEqual({ entity: 'document', id, op: 'delete' });
      expect(JSON.stringify(after.body)).not.toContain('zq-g-moving');
    });

    it('sends a guest who becomes a member the people and templates that were kept from them', async () => {
      const before = await fresh('guest');
      await applied('admin', 'workspace_member.set_role', { user_id: people.guest, role: 'member' });
      const after = await pull(app, people.guest, workspaceId, before.cursor, before.held);
      const text = JSON.stringify(after.body);
      expect(text).toContain('zq-workspace-template');
      expect(text).toContain('zq-goal-name');
      expect(text).toContain('zq-goal-update');
      expect(text).toContain('zq-workspace-document');
      expect(text).toContain('zq-workspace-doc-comment');
      expect(text).not.toContain('zq-workspace-trashed');
      expect(after.parsed?.changes.map((c) => c.entity)).toContain('initiative_project');
      expect(after.parsed?.changes.filter((c) => c.entity === 'user')).toHaveLength(PEOPLE.length);
      expect(after.parsed?.bootstrap.teams).toContain(teams.o);
      expectNoLeak(
        after.parsed?.changes.filter((c) => c.entity === 'issue'),
        'teammate',
        'promoted guest',
      );
    });

    it('rebuilds the copy of a member who becomes a guest, with nothing of the public teams', async () => {
      await applied('owner', 'initiative.update', { initiative_id: goal.id, owner_id: people.teammate });
      const before = await fresh('teammate');
      await applied('admin', 'workspace_member.set_role', { user_id: people.teammate, role: 'guest' });
      const [owned] = await database.db.select().from(initiative).where(eq(initiative.id, goal.id));
      expect(owned?.ownerId).toBeNull();
      const reset = await pull(app, people.teammate, workspaceId, before.cursor, before.held);
      expect(reset.body).toMatchObject({ type: 'reset' });
      const again = await pull(app, people.teammate, workspaceId, null, NOTHING);
      expect(JSON.stringify(again.body)).not.toContain('zq-o-');
      expect(JSON.stringify(again.body)).not.toContain('zq-goal');
      expect(JSON.stringify(again.body)).not.toContain('zq-workspace-doc');
      const [row] = await database.db
        .select({ role: workspaceMember.role })
        .from(workspaceMember)
        .where(eq(workspaceMember.userId, people.teammate));
      expect(row?.role).toBe('guest');
    });

    it('purges a public team that is made private from everyone who is not in it', async () => {
      const before = await fresh('member');
      await applied('owner', 'team.set_access', { team_id: teams.o, access: 'private' });
      const after = await pull(app, people.member, workspaceId, before.cursor, before.held);
      expect(after.parsed?.purge.teams).toEqual([teams.o]);
      expect(after.parsed?.purge.projects).toContain(projects.o);
      expectNoLeak(after.parsed?.changes, 'member', 'after the team turned private');
      await who('member').get(`/api/issues/${issues.o}`).expect(404);
    });

    it('takes someone removed from a team out of its sub-teams too', async () => {
      await applied('owner', 'team_member.remove', { team_id: teams.k, user_id: people.insider });
      const rows = await database.db
        .select({ teamId: teamMember.teamId })
        .from(teamMember)
        .where(eq(teamMember.userId, people.insider));
      expect(rows.map((r) => r.teamId)).not.toContain(teams.ks);
      await who('insider').get(`/api/issues/${issues.ks}`).expect(404);
    });
  });
});
