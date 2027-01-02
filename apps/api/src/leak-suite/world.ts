import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type PullResponse,
  type PushResponse,
  pullResponseSchema,
  pushResponseSchema,
  type SyncEntity,
} from '@thrustq/shared';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { expect } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { IMPORT_FETCH } from '../data-import/source-http.js';
import type { Db } from '../database/database.js';
import {
  activityEvent,
  activityEventRef,
  assignmentMarker,
  comment,
  document,
  issueAlias,
  issueGithub,
  issueGitLink,
  issueRelation,
  projectMember,
  reaction,
  teamMember,
  teamStatus,
  workspaceMember,
} from '../database/schema.js';
import { changes } from '../sync/change-writer.js';
import {
  createComment,
  createCycle,
  createDashboard,
  createDocument,
  createDocumentComment,
  createDocumentTemplate,
  createFavorite,
  createGitSettings,
  createGroupCollapse,
  createInitiative,
  createInitiativeProject,
  createInitiativeUpdate,
  createIssue,
  createIssueGithub,
  createIssueGitLink,
  createIssueLabel,
  createIssueRelation,
  createIssueReminder,
  createIssueSubscription,
  createIssueTemplate,
  createLabel,
  createMilestone,
  createNotification,
  createNotificationPreference,
  createPageNotification,
  createPageSubscription,
  createProject,
  createProjectMember,
  createProjectUpdate,
  createProjectUpdateComment,
  createProjectUpdateReaction,
  createSavedView,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';

// The world of the leak suite (#211, #135): one workspace with everything a person could be kept from, and one
// person for every way of being kept from it. Every suite file builds it on its own database, and the files read it
// through the real HTTP API. Nothing here decides who may see what: each row is declared with the people who may
// receive it (the data model's "Sync scopes"), and the suite checks the server against that declaration.
//
//   workspace W   owner (no team)
//     team T      teamMember, projectMember, former (removed, still listed in T and S)
//       P         public project: the open issue, its comment, label, alias and Activity
//       S         private project, member: projectMember (and former): the secret issue and its family
//       A         private archived project, member: projectMember
//     team B      otherTeamMember: an own public project
//     nonMember   in W, in no team
//   workspace X   outsider: an owner of another workspace
//   stranger      has an account, belongs to no workspace
//
// Strings that name a hidden row (titles, bodies, names) contain `zq-` so a leak is a plain substring of an answer.

export type Viewer =
  | 'owner'
  | 'teamMember'
  | 'projectMember'
  | 'nonMember'
  | 'otherTeamMember'
  | 'former'
  | 'outsider'
  | 'stranger';

export const viewers: readonly Viewer[] = [
  'owner',
  'teamMember',
  'projectMember',
  'nonMember',
  'otherTeamMember',
  'former',
  'outsider',
  'stranger',
];

/** Who the leak suite means by each kind of person in the issue (#211): the people an attacker or a mistake would be. */
export const viewerKinds: Readonly<Record<Viewer, string>> = {
  owner: 'owner of the workspace',
  teamMember: 'member without access to the private project',
  projectMember: 'member of the private project',
  nonMember: 'member of the workspace outside the team',
  otherTeamMember: 'member of another team',
  former: 'former member (removed, with stale memberships)',
  outsider: 'member of another workspace',
  stranger: 'signed in, in no workspace',
};

/** The people in W (current members), who all receive its workspace-wide rows. */
export const currentMembers: readonly Viewer[] = [
  'owner',
  'teamMember',
  'projectMember',
  'nonMember',
  'otherTeamMember',
];

/** The id of the notification of `person` about the issue called `tag` in the world (`notify` in `createWorld`). */
export function notificationNamed(world: Pick<World, 'rows'>, person: Viewer, tag: string): string {
  const found = world.rows.find(
    (row) => row.entity === 'notification' && row.name === `notification of ${person} about ${tag}`,
  );
  if (!found) throw new Error(`The world has no notification of ${person} about ${tag}`);
  return found.id;
}

/** One row of the world, and who may receive it now. */
export interface TrackedRow {
  readonly entity: SyncEntity;
  readonly id: string;
  /** What it is, for a failure message. */
  readonly name: string;
  /** Who may receive the row (as an upsert) from the workspace `workspace`. */
  readonly to: readonly Viewer[];
  /** Which workspace pulls carry it. */
  readonly workspace: 'W' | 'X';
  /** Who was once allowed to have it, and so may be told it is gone (a `delete`, never the row). */
  readonly once: readonly Viewer[];
  /** Strings no answer to someone outside `to` may contain: text that only this row has. */
  readonly needles: readonly string[];
  /** The projects the row is in or names (an old ID names the project it was in). For the tests of losing a project. */
  readonly projects: readonly ProjectLabel[];
}

/** The projects of the world: the open one, the secret one, the archived private one, the other team's, the foreign one. */
export type ProjectLabel = 'P' | 'S' | 'A' | 'B' | 'X';

export interface World {
  readonly app: INestApplication;
  readonly db: Db;
  readonly workspaceId: string;
  readonly otherWorkspaceId: string;
  readonly people: Readonly<Record<Viewer, string>>;
  readonly rows: TrackedRow[];
  /** The ids a test needs by name. */
  readonly ids: {
    readonly teamT: string;
    readonly teamB: string;
    /** The cycle of team T. */
    readonly cycleT: string;
    /** A status of team T with a name of its own. */
    readonly statusT: string;
    readonly projectP: string;
    readonly projectS: string;
    readonly projectA: string;
    readonly projectB: string;
    readonly issueP: string;
    readonly issueS: string;
    readonly issueA: string;
    readonly issueB: string;
    /** In S, moved into P. */
    readonly issueSToP: string;
    /** In P, moved into S. */
    readonly issuePToS: string;
    readonly commentS: string;
    readonly labelId: string;
    /** The milestone and the update of S. */
    readonly milestoneS: string;
    readonly updateS: string;
    readonly updateCommentS: string;
    readonly templateS: string;
    /** The initiative that holds P, S, A and B. */
    readonly initiativeId: string;
    /** The document of S and its comment, and the document of P. */
    readonly documentS: string;
    readonly documentTemplateT: string;
    readonly documentCommentS: string;
    readonly documentP: string;
  };
}

let counter = 0;
/** A UUID that sorts after the one before it, shaped like a v7 (the protocol wants client-made v7 ids). */
export const uuid7 = () => `0193f500-0000-7000-8000-${(++counter + 0x7000).toString(16).padStart(12, '0')}`;

export async function startApp(databaseUrl: string): Promise<INestApplication> {
  // The job runner is on: an invitation queues its email in the same transaction, and the queue needs it.
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    JOBS_RUNNER: 'on',
    // So the suite walks the GitHub App's routes, which are not there without it.
    GITHUB_APP: 'on',
    PUBLIC_APP_URL: 'https://app.thrustq.test',
    SIGN_IN_CODE_SECRET: 'test-only-sign-in-code-secret-0123456789',
  });
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG)
    .useValue(config)
    // The import's sources are never reached: every list of theirs is empty.
    .overrideProvider(IMPORT_FETCH)
    .useValue(async () => new Response('[]', { status: 200 }))
    .compile();
  const app = configureApp(module.createNestApplication({ logger: false }));
  await app.init();
  return app;
}

/** The HTTP client of a person: every call carries their session (the test header). `null` is nobody signed in. */
export function as(app: INestApplication, userId: string | null) {
  const http = () => request(app.getHttpServer());
  const withUser = <T extends request.Test>(call: T): T => (userId ? (call.set(TEST_USER_HEADER, userId) as T) : call);
  return {
    get: (path: string) => withUser(http().get(path)),
    post: (path: string, body: unknown = {}) =>
      withUser(
        http()
          .post(path)
          .send(body as object),
      ),
    put: (path: string, body: unknown = {}) =>
      withUser(
        http()
          .put(path)
          .send(body as object),
      ),
    patch: (path: string, body: unknown = {}) =>
      withUser(
        http()
          .patch(path)
          .send(body as object),
      ),
    delete: (path: string) => withUser(http().delete(path)),
    /** A body sent as it is, for a route that reads bytes. */
    raw: (path: string, body: string) => withUser(http().post(path).send(body)),
  };
}

export interface Held {
  readonly teams: readonly string[];
  readonly projects: readonly string[];
}
export const NOTHING: Held = { teams: [], projects: [] };

export const pullBody = (workspaceId: string, cursor: string | null, held: Held = NOTHING) => ({
  protocol_version: 1,
  workspace_id: workspaceId,
  cursor,
  held,
});

/** What `POST /api/sync/pull` answered: the status and the whole body, to scan for what must not be in it. */
export interface PullAnswer {
  readonly status: number;
  readonly body: unknown;
  /** The parsed `changes` answer, when it was one. */
  readonly parsed: Extract<PullResponse, { type: 'changes' }> | null;
}

export async function pull(
  app: INestApplication,
  userId: string,
  workspaceId: string,
  cursor: string | null,
  held: Held = NOTHING,
): Promise<PullAnswer> {
  const response = await as(app, userId).post('/api/sync/pull', pullBody(workspaceId, cursor, held));
  let parsed: PullAnswer['parsed'] = null;
  if (response.status === 200) {
    const answer = pullResponseSchema.parse(response.body);
    if (answer.type === 'changes') parsed = answer;
  }
  return { status: response.status, body: response.body, parsed };
}

/** Pushes mutations as `userId` and returns the parsed results. */
export async function push(
  app: INestApplication,
  userId: string,
  workspaceId: string,
  mutations: readonly { name: string; args: Record<string, unknown> }[],
): Promise<Extract<PushResponse, { type: 'results' }>['results']> {
  const response = await as(app, userId).post('/api/sync/push', {
    protocol_version: 1,
    workspace_id: workspaceId,
    client_id: uuid7(),
    mutations: mutations.map(({ name, args }) => ({ mutation_id: uuid7(), name, args })),
  });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const answer = pushResponseSchema.parse(response.body);
  if (answer.type !== 'results') throw new Error(`expected results, got ${JSON.stringify(answer)}`);
  return answer.results;
}

/** The scopes a first sync would bootstrap: what an up-to-date client holds. */
export function heldOf(answer: PullAnswer): Held {
  return answer.parsed ? { teams: answer.parsed.bootstrap.teams, projects: answer.parsed.bootstrap.projects } : NOTHING;
}

export async function createWorld(db: Db, app: INestApplication): Promise<World> {
  const rows: TrackedRow[] = [];
  const track = (
    entity: SyncEntity,
    id: string,
    name: string,
    to: readonly Viewer[],
    extra: {
      once?: readonly Viewer[];
      needles?: readonly string[];
      workspace?: 'W' | 'X';
      projects?: readonly ProjectLabel[];
    } = {},
  ) =>
    rows.push({
      entity,
      id,
      name,
      to,
      workspace: extra.workspace ?? 'W',
      once: extra.once ?? [],
      needles: extra.needles ?? [],
      projects: extra.projects ?? [],
    });

  const workspace = await createWorkspace(db, { name: 'Leak suite workspace' });
  const workspaceId = workspace.id;
  const owner = await createWorkspaceMember(db, { workspaceId, role: 'owner' });
  const teamT = await createTeam(db, { workspaceId, name: 'Team zq-team-t' });
  const teamB = await createTeam(db, { workspaceId, name: 'Team zq-team-b' });

  const projectP = await createProject(db, {
    teamId: teamT.id,
    access: 'public',
    name: 'Open zq-open-project',
    prefix: 'OPEN',
  });
  const projectS = await createProject(db, {
    teamId: teamT.id,
    access: 'private',
    name: 'Secret zq-secret-project',
    prefix: 'SECR',
  });
  const projectA = await createProject(db, {
    teamId: teamT.id,
    access: 'private',
    name: 'Archived zq-archived-project',
    prefix: 'ARCH',
    archivedAt: new Date(),
  });
  const projectB = await createProject(db, {
    teamId: teamB.id,
    access: 'public',
    name: 'Bee zq-bee-project',
    prefix: 'BEES',
  });

  const teamMemberRow = await createTeamMember(db, { teamId: teamT.id });
  const projectMemberOfS = await createProjectMember(db, { projectId: projectS.id });
  await createProjectMember(db, { projectId: projectA.id, userId: projectMemberOfS.userId });
  const nonMember = await createWorkspaceMember(db, { workspaceId });
  const otherTeamMember = await createTeamMember(db, { teamId: teamB.id });
  const formerOfS = await createProjectMember(db, { projectId: projectS.id });
  await createProjectMember(db, { projectId: projectA.id, userId: formerOfS.userId });
  // A former owner whose removal left its team and project memberships behind: only `removed_at` keeps them out.
  await db
    .update(workspaceMember)
    .set({ role: 'owner', removedAt: new Date() })
    .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, formerOfS.userId)));
  const outsider = await createWorkspaceMember(db, { role: 'owner' });
  const stranger = await createUser(db);
  const otherWorkspaceId = outsider.workspaceId;

  const people: Record<Viewer, string> = {
    owner: owner.userId,
    teamMember: teamMemberRow.userId,
    projectMember: projectMemberOfS.userId,
    nonMember: nonMember.userId,
    otherTeamMember: otherTeamMember.userId,
    former: formerOfS.userId,
    outsider: outsider.userId,
    stranger: stranger.id,
  };

  const inP: readonly Viewer[] = ['owner', 'teamMember', 'projectMember'];
  const inS: readonly Viewer[] = ['owner', 'projectMember'];
  const inB: readonly Viewer[] = ['owner', 'otherTeamMember'];

  // Workspace scope: W, its people and its labels reach every current member and nobody else.
  const workspaceLabel = await createLabel(db, { workspaceId, name: 'Label zq-label' });
  track('workspace', workspaceId, 'workspace W', currentMembers);
  const memberships = await db.select().from(workspaceMember).where(eq(workspaceMember.workspaceId, workspaceId));
  for (const row of memberships) {
    track('workspace_member', row.id, `membership of ${row.userId}`, currentMembers);
    track('user', row.userId, `person ${row.userId}`, currentMembers);
  }
  track('label', workspaceLabel.id, 'label', currentMembers);

  // Team scope: a team and its members reach the team's members and the owners.
  track('team', teamT.id, 'team T', inP, { needles: [teamT.name] });
  track('team', teamB.id, 'team B', inB, { needles: [teamB.name] });
  for (const row of await db
    .select()
    .from(teamMember)
    .where(inArray(teamMember.teamId, [teamT.id, teamB.id]))) {
    track('team_member', row.id, `member of team ${row.teamId}`, row.teamId === teamT.id ? inP : inB);
  }
  // Statuses (#714) are in the team scope: the six every team gets, and one with a name of its own per team.
  const addStatus = async (teamId: string, name: string) => {
    const [row] = await db
      .insert(teamStatus)
      .values({ workspaceId, teamId, category: 'todo', name, position: 1 })
      .returning();
    if (!row) throw new Error('The status was not written');
    return row;
  };
  const statusOfT = await addStatus(teamT.id, 'Status zq-status-t');
  const statusOfB = await addStatus(teamB.id, 'Status zq-status-b');
  for (const row of await db
    .select()
    .from(teamStatus)
    .where(inArray(teamStatus.teamId, [teamT.id, teamB.id]))) {
    const own = row.id === statusOfT.id || row.id === statusOfB.id;
    const to = row.teamId === teamT.id ? inP : inB;
    track('team_status', row.id, `status of team ${row.teamId}`, to, own ? { needles: [row.name] } : {});
  }
  // Cycles (#419) are in the team scope too: a cycle's name is the text a leak would show.
  const cycleOfT = await createCycle(db, { teamId: teamT.id, name: 'Cycle zq-cycle-t' });
  const cycleOfB = await createCycle(db, { teamId: teamB.id, name: 'Cycle zq-cycle-b' });
  track('cycle', cycleOfT.id, 'cycle of team T', inP, { needles: [cycleOfT.name ?? ''] });
  track('cycle', cycleOfB.id, 'cycle of team B', inB, { needles: [cycleOfB.name ?? ''] });

  // Project scope: the projects, their members and the families of their issues.
  track('project', projectP.id, 'project P', inP, { needles: [projectP.name, projectP.prefix], projects: ['P'] });
  track('project', projectS.id, 'private project S', inS, {
    needles: [projectS.name, projectS.prefix],
    projects: ['S'],
  });
  track('project', projectA.id, 'archived private project A', inS, {
    needles: [projectA.name, projectA.prefix],
    projects: ['A'],
  });
  track('project', projectB.id, 'project B of the other team', inB, {
    needles: [projectB.name, projectB.prefix],
    projects: ['B'],
  });
  for (const row of await db
    .select()
    .from(projectMember)
    .where(inArray(projectMember.projectId, [projectS.id, projectA.id]))) {
    track('project_member', row.id, `member of private project ${row.projectId}`, inS, {
      projects: [row.projectId === projectS.id ? 'S' : 'A'],
    });
  }

  // Milestones and updates (#696) are in the project scope: their names and bodies are what a leak would show.
  const milestones: Record<string, string> = {};
  const updates: Record<string, string> = {};
  const updateComments: Record<string, string> = {};
  for (const [project, label, to, tag] of [
    [projectP, 'P', inP, 'P'],
    [projectS, 'S', inS, 'S'],
    [projectA, 'A', inS, 'A'],
  ] as const) {
    const step = await createMilestone(db, { projectId: project.id, name: `Milestone zq-milestone-${tag}` });
    track('milestone', step.id, `milestone of ${tag}`, to, { needles: [step.name], projects: [label] });
    milestones[tag] = step.id;
    const report = await createProjectUpdate(db, {
      projectId: project.id,
      authorId: owner.userId,
      body: `Update zq-update-${tag}`,
    });
    track('project_update', report.id, `update of ${tag}`, to, { needles: [report.body], projects: [label] });
    updates[tag] = report.id;
    const note = await createProjectUpdateComment(db, {
      projectUpdateId: report.id,
      authorId: owner.userId,
      body: `Comment zq-update-comment-${tag}`,
    });
    track('project_update_comment', note.id, `comment on the update of ${tag}`, to, {
      needles: [note.body],
      projects: [label],
    });
    updateComments[tag] = note.id;
    const cheer = await createProjectUpdateReaction(db, {
      projectUpdateId: report.id,
      commentId: note.id,
      userId: owner.userId,
    });
    track('project_update_reaction', cheer.id, `reaction on the update of ${tag}`, to, { projects: [label] });
  }

  // Issue templates (#703): the workspace's, a team's, or those of a project. Their names and texts are what a leak
  // would show.
  const templates: Record<string, string> = {};
  for (const [tag, teamId, project, label, to] of [
    ['workspace', null, null, null, currentMembers],
    ['team-t', teamT.id, null, null, inP],
    ['team-b', teamB.id, null, null, inB],
    ['in-open', teamT.id, projectP, 'P', inP],
    ['in-secret', teamT.id, projectS, 'S', inS],
  ] as const) {
    const made = await createIssueTemplate(db, {
      workspaceId,
      createdBy: owner.userId,
      teamId,
      projectId: project?.id ?? null,
      name: `Template zq-template-${tag}`,
      description: `Preset zq-preset-${tag}`,
    });
    track('issue_template', made.id, `template ${tag}`, to, {
      needles: [made.name, made.description],
      projects: label === null ? [] : [label],
    });
    templates[tag] = made.id;
  }

  // Documents (#710) are where their place is: the workspace's reach every current member, a team's its members, a
  // project's who sees it. Their titles, texts and comments are what a leak would show.
  const documents: Record<string, { id: string; commentId: string }> = {};
  for (const [tag, teamId, projectId, label, to] of [
    ['workspace', null, null, null, currentMembers],
    ['team-t', teamT.id, null, null, inP],
    ['team-b', teamB.id, null, null, inB],
    ['in-open', null, projectP.id, 'P', inP],
    ['in-secret', null, projectS.id, 'S', inS],
    ['in-archived', null, projectA.id, 'A', inS],
  ] as const) {
    const projects = label === null ? [] : [label];
    const made = await createDocument(db, {
      workspaceId,
      creatorId: owner.userId,
      teamId,
      projectId,
      title: `Document zq-document-${tag}`,
      content: `Text zq-content-${tag}`,
    });
    track('document', made.id, `document ${tag}`, to, { needles: [made.title, made.content], projects });
    const note = await createDocumentComment(db, { documentId: made.id, body: `Remark zq-remark-${tag}` });
    track('document_comment', note.id, `comment on the document ${tag}`, to, { needles: [note.body], projects });
    documents[tag] = { id: made.id, commentId: note.id };
  }
  // Document templates (#810): the workspace's, or a team's.
  const documentTemplates: Record<string, string> = {};
  for (const [tag, teamId, to] of [
    ['workspace', null, currentMembers],
    ['team-t', teamT.id, inP],
    ['team-b', teamB.id, inB],
  ] as const) {
    const made = await createDocumentTemplate(db, {
      workspaceId,
      createdBy: owner.userId,
      teamId,
      name: `Doc template zq-doc-template-${tag}`,
      content: `Preset zq-doc-preset-${tag}`,
    });
    track('document_template', made.id, `document template ${tag}`, to, { needles: [made.name, made.content] });
    documentTemplates[tag] = made.id;
  }
  // One in the trash: who saw it is told it is gone, and nobody gets the row.
  const trashed = await createDocument(db, {
    workspaceId,
    creatorId: owner.userId,
    projectId: projectP.id,
    title: 'Document zq-document-trashed',
    content: 'Text zq-content-trashed',
    deletedAt: new Date(),
    deletedBy: owner.userId,
  });
  await db.update(document).set({ deletedRootId: trashed.id }).where(eq(document.id, trashed.id));
  track('document', trashed.id, 'document in the trash', [], {
    needles: [trashed.title, trashed.content],
    once: inP,
    projects: ['P'],
  });

  /** An issue with a comment, a label, and everything `createIssue` and `createComment` write under it. */
  async function family(
    project: { id: string },
    label: ProjectLabel,
    to: readonly Viewer[],
    tag: string,
    extra: { assigneeId?: string; label?: boolean } = {},
  ) {
    const projects = [label];
    const created = await createIssue(db, {
      projectId: project.id,
      creatorId: owner.userId,
      title: `Title zq-${tag}`,
      description: `Description zq-${tag}`,
      assigneeId: extra.assigneeId,
    });
    const note = await createComment(db, { issueId: created.id, authorId: owner.userId, body: `Comment zq-${tag}` });
    track('issue', created.id, `issue ${tag}`, to, { needles: [created.title, created.description ?? ''], projects });
    track('comment', note.id, `comment ${tag}`, to, { needles: [note.body], projects });
    for (const row of await db
      .insert(reaction)
      .values([
        { issueId: created.id, userId: owner.userId, emoji: '👍' },
        { issueId: created.id, commentId: note.id, userId: owner.userId, emoji: '🎉' },
      ])
      .returning()) {
      track('reaction', row.id, `reaction on ${tag}`, to, { projects });
    }
    for (const row of await db.select().from(issueAlias).where(eq(issueAlias.issueId, created.id))) {
      track('issue_alias', row.id, `alias of ${tag}`, to, { projects });
    }
    for (const row of await db.select().from(activityEvent).where(eq(activityEvent.issueId, created.id))) {
      track('activity_event', row.id, `activity ${row.kind} of ${tag}`, to, { projects });
    }
    const link = await createIssueGitLink(db, {
      issueId: created.id,
      title: `Pull request zq-pr-${tag}`,
      url: `https://github.com/acme/zq-repo-${tag}/pull/1`,
      repository: `acme/zq-repo-${tag}`,
    });
    track('issue_git_link', link.id, `pull request of ${tag}`, to, {
      needles: [link.title, link.repository],
      projects,
    });
    const onGithub = await createIssueGithub(db, {
      issueId: created.id,
      repository: `acme/zq-synced-${tag}`,
      url: `https://github.com/acme/zq-synced-${tag}/issues/1`,
    });
    track('issue_github', onGithub.id, `GitHub issue of ${tag}`, to, { needles: [onGithub.repository], projects });
    if (extra.label) {
      const attached = await createIssueLabel(db, { issueId: created.id, labelId: workspaceLabel.id });
      track('issue_label', attached.id, `label on ${tag}`, to, { projects });
    }
    return { issue: created, comment: note };
  }

  // The branch name format (#693): every member's.
  const gitFormat = await createGitSettings(db, { workspaceId, branchFormat: 'zq-format-w/{key}' });
  track(
    'git_settings',
    gitFormat.id,
    'branch format of W',
    ['owner', 'teamMember', 'projectMember', 'nonMember', 'otherTeamMember'],
    {
      needles: [gitFormat.branchFormat],
    },
  );
  const open = await family(projectP, 'P', inP, 'open', { label: true });
  const secret = await family(projectS, 'S', inS, 'secret', { label: true });
  const archived = await family(projectA, 'A', inS, 'archived');
  const bee = await family(projectB, 'B', inB, 'bee');
  // Assignment markers: the person's own, in the user scope, only while they see the issue's project.
  const assignedSecret = await family(projectS, 'S', inS, 'assigned-secret', { assigneeId: projectMemberOfS.userId });
  const assignedOpen = await family(projectP, 'P', inP, 'assigned-open', { assigneeId: teamMemberRow.userId });
  for (const [issueId, person, tag, projectLabel] of [
    [assignedSecret.issue.id, 'projectMember', 'secret', 'S'],
    [assignedOpen.issue.id, 'teamMember', 'open', 'P'],
  ] as const) {
    for (const row of await db.select().from(assignmentMarker).where(eq(assignmentMarker.issueId, issueId))) {
      track('assignment_marker', row.id, `assignment marker of ${tag}`, [person], { projects: [projectLabel] });
    }
  }
  // Saved views: personal, in the user scope.
  const viewOfSecret = await createSavedView(db, {
    userId: projectMemberOfS.userId,
    workspaceId,
    name: 'View zq-view-secret',
    scope: 'project',
    projectId: projectS.id,
  });
  const viewOfOpen = await createSavedView(db, {
    userId: teamMemberRow.userId,
    workspaceId,
    name: 'View zq-view-open',
    scope: 'team',
    teamId: teamT.id,
  });
  const viewOfMine = await createSavedView(db, {
    userId: owner.userId,
    workspaceId,
    name: 'View zq-view-mine',
    scope: 'my_issues',
  });
  track('saved_view', viewOfSecret.id, 'saved view of S', ['projectMember'], { needles: [viewOfSecret.name] });
  track('saved_view', viewOfOpen.id, 'saved view of T', ['teamMember'], { needles: [viewOfOpen.name] });
  track('saved_view', viewOfMine.id, 'saved view My issues', ['owner'], { needles: [viewOfMine.name] });
  // Shared with the team (#444, P5): in the team scope, so the people of T and the owners receive it, and only them. A
  // view of S also needs S: a person of T who is not in S is sent neither the view nor the id of the project.
  const sharedOfOpen = await createSavedView(db, {
    userId: teamMemberRow.userId,
    workspaceId,
    name: 'View zq-view-shared-open',
    scope: 'team',
    teamId: teamT.id,
    sharedWithTeamId: teamT.id,
  });
  const sharedOfSecret = await createSavedView(db, {
    userId: projectMemberOfS.userId,
    workspaceId,
    name: 'View zq-view-shared-secret',
    scope: 'project',
    projectId: projectS.id,
    sharedWithTeamId: teamT.id,
  });
  track('saved_view', sharedOfOpen.id, 'saved view of T shared with T', inP, { needles: [sharedOfOpen.name] });
  track('saved_view', sharedOfSecret.id, 'saved view of S shared with T', ['owner', 'projectMember'], {
    needles: [sharedOfSecret.name],
    projects: ['S'],
  });

  // Dashboards (#777): a personal one of a person in T, and one shared with T, which only the people of T receive.
  const boardOfMine = await createDashboard(db, {
    userId: teamMemberRow.userId,
    workspaceId,
    name: 'Dashboard zq-board-mine',
  });
  const boardOfOpen = await createDashboard(db, {
    userId: teamMemberRow.userId,
    workspaceId,
    name: 'Dashboard zq-board-shared',
    sharedWithTeamId: teamT.id,
  });
  track('dashboard', boardOfMine.id, 'dashboard of a person in T', ['teamMember'], { needles: [boardOfMine.name] });
  track('dashboard', boardOfOpen.id, 'dashboard shared with T', inP, { needles: [boardOfOpen.name] });
  const boardOfTheirs = await createDashboard(db, {
    userId: projectMemberOfS.userId,
    workspaceId,
    name: 'Dashboard zq-board-theirs',
  });
  track('dashboard', boardOfTheirs.id, 'dashboard of a member of S', ['projectMember'], {
    needles: [boardOfTheirs.name],
  });

  // Notifications, subscriptions and preferences (#431, P7, P8): the person's own, in the user scope, and the first two
  // only while the person sees the issue. A person who lost the issue still has the row, and it is never delivered.
  const notify = async (
    issueId: string,
    person: Viewer,
    tag: string,
    projectLabel: ProjectLabel,
    receives: boolean,
  ) => {
    const note = await createNotification(db, {
      issueId,
      userId: people[person],
      actorId: owner.userId,
      type: 'status_changed',
      data: { note: `zq-notification-${tag}` },
    });
    track('notification', note.id, `notification of ${person} about ${tag}`, receives ? [person] : [], {
      needles: [`zq-notification-${tag}`],
      projects: [projectLabel],
    });
    const choice = await createIssueSubscription(db, { issueId, userId: people[person], subscribed: false });
    track('issue_subscription', choice.id, `subscription of ${person} to ${tag}`, receives ? [person] : [], {
      projects: [projectLabel],
    });
    const reminder = await createIssueReminder(db, { issueId, userId: people[person] });
    track('issue_reminder', reminder.id, `reminder of ${person} on ${tag}`, receives ? [person] : [], {
      projects: [projectLabel],
    });
  };
  await notify(secret.issue.id, 'projectMember', 'secret', 'S', true);
  await notify(assignedOpen.issue.id, 'teamMember', 'open', 'P', true);
  // About an issue the person can't see (P8): a leftover of an earlier access, never delivered.
  await notify(secret.issue.id, 'teamMember', 'hidden-secret', 'S', false);
  await notify(bee.issue.id, 'teamMember', 'hidden-bee', 'B', false);
  for (const [person, type] of [
    ['owner', 'assigned'],
    ['teamMember', 'commented'],
  ] as const) {
    const setting = await createNotificationPreference(db, { userId: people[person], workspaceId, type, email: true });
    track('notification_preference', setting.id, `notification preference of ${person}`, [person]);
  }
  // The collapsed list groups (#449): one setting per person, never sent to anybody else.
  for (const [person, status] of [
    ['owner', 'backlog'],
    ['teamMember', 'todo'],
    ['projectMember', 'done'],
  ] as const) {
    const choice = await createGroupCollapse(db, { userId: people[person], workspaceId, status });
    track('group_collapse', choice.id, `collapsed group of ${person}`, [person]);
  }
  // Favorites (#699): a person's own, never sent to anybody else. The row names its target by id only, so it stays with
  // its person when they lose the target: here one of the open project's issue, and one that names the private issue.
  for (const [person, targetId] of [
    ['owner', secret.issue.id],
    ['teamMember', assignedOpen.issue.id],
    ['projectMember', secret.issue.id],
  ] as const) {
    const kept = await createFavorite(db, { userId: people[person], workspaceId, targetId });
    track('favorite', kept.id, `favorite of ${person}`, [person]);
  }
  // Notifications and subscriptions of initiatives and documents (#810): the person's own, in the user scope. A
  // document's only while the person sees it.
  for (const [person, tag, receives] of [
    ['teamMember', 'in-open', true],
    ['projectMember', 'in-secret', true],
    ['teamMember', 'in-secret', false],
  ] as const) {
    const documentId = documents[tag]?.id as string;
    const about = { userId: people[person], workspaceId, documentId };
    const note = await createPageNotification(db, {
      ...about,
      type: 'commented',
      data: { note: `zq-page-notification-${person}-${tag}` },
    });
    const choice = await createPageSubscription(db, about);
    const to = receives ? [person] : [];
    track('page_notification', note.id, `notification of ${person} about the document ${tag}`, to, {
      needles: [`zq-page-notification-${person}-${tag}`],
    });
    track('page_subscription', choice.id, `subscription of ${person} to the document ${tag}`, to);
  }

  // The two issues that move: S to P (a person who sees P but not S gets the issue, not the ID it had in S) and P to S
  // (a person who saw it in P is told it is gone, and gets nothing else of it).
  const sToP = await family(projectS, 'S', inS, 'moves-out-of-secret');
  const pToS = await family(projectP, 'P', inP, 'moves-into-secret');

  // Relations (#424, P15): a relation reaches only people who can see both of its issues.
  const relate = async (
    from: { id: string },
    to: { id: string },
    type: 'blocks' | 'related',
    viewers: readonly Viewer[],
    projects: readonly ProjectLabel[],
    name: string,
  ) => {
    const relation = await createIssueRelation(db, { issueId: from.id, relatedIssueId: to.id, type });
    track('issue_relation', relation.id, name, viewers, { projects });
    return relation;
  };
  // Both in P: everyone who sees P. P and S: who sees both. P and B (another team): only the owner sees both.
  await relate(open.issue, assignedOpen.issue, 'related', inP, ['P'], 'relation within P');
  await relate(open.issue, secret.issue, 'blocks', inS, ['P', 'S'], 'relation between P and the secret S');
  await relate(bee.issue, open.issue, 'blocks', ['owner'], ['B', 'P'], 'relation between B and P');
  // The two issues that move keep their relations: S to P ends inside P, P to S ends across P and S.
  const relationOfSToP = await relate(
    sToP.issue,
    open.issue,
    'blocks',
    inS,
    ['S', 'P'],
    'relation of the issue S to P',
  );
  const relationOfPToS = await relate(open.issue, pToS.issue, 'blocks', inP, ['P'], 'relation of the issue P to S');

  // An initiative (#709) with a project of every kind. It and its update are everyone's; each link is its project's,
  // so a link's id is what would tell that a hidden project is part of it.
  const goal = await createInitiative(db, { workspaceId, name: 'Initiative zq-initiative', creatorId: owner.userId });
  track('initiative', goal.id, 'initiative of W', currentMembers, { needles: [goal.name] });
  for (const [project, label, to] of [
    [projectP, 'P', inP],
    [projectS, 'S', inS],
    [projectA, 'A', inS],
    [projectB, 'B', inB],
  ] as const) {
    const link = await createInitiativeProject(db, { initiativeId: goal.id, projectId: project.id });
    track('initiative_project', link.id, `initiative's project ${label}`, to, { projects: [label] });
  }
  const report = await createInitiativeUpdate(db, {
    initiativeId: goal.id,
    authorId: owner.userId,
    body: 'Update zq-initiative-update',
  });
  track('initiative_update', report.id, 'update of the initiative', currentMembers, { needles: [report.body] });
  const followed = { userId: people.nonMember, workspaceId, initiativeId: goal.id };
  const news = await createPageNotification(db, { ...followed, data: { note: 'zq-initiative-notification' } });
  track('page_notification', news.id, 'notification about the initiative', ['nonMember'], {
    needles: ['zq-initiative-notification'],
  });
  const follows = await createPageSubscription(db, followed);
  track('page_subscription', follows.id, 'subscription to the initiative', ['nonMember']);

  // The rows were written without changes: log them, as their mutations would have. The moves come after, as they are.
  const entities = new Map<SyncEntity, string[]>();
  for (const row of rows) entities.set(row.entity, [...(entities.get(row.entity) ?? []), row.id]);
  await db.transaction(async (tx) => {
    for (const [entity, ids] of entities) await changes.upsert(tx, entity, ids);
  });

  const moved = await push(app, owner.userId, workspaceId, [
    { name: 'issue.move', args: { issue_id: sToP.issue.id, project_id: projectP.id } },
    { name: 'issue.move', args: { issue_id: pToS.issue.id, project_id: projectS.id } },
  ]);
  for (const result of moved) expect(result, JSON.stringify(result)).toMatchObject({ status: 'applied' });

  // What the moves wrote: the old rows now sit under another project, and there are new aliases, entries and refs.
  const retarget = (
    entity: SyncEntity,
    id: string,
    to: readonly Viewer[],
    was: readonly Viewer[],
    projects: readonly ProjectLabel[],
  ) => {
    const index = rows.findIndex((row) => row.entity === entity && row.id === id);
    const current = rows[index];
    if (!current) throw new Error(`${entity} ${id} is not tracked`);
    rows[index] = { ...current, to, projects, once: was.filter((person) => !to.includes(person)) };
  };
  const known = new Set(rows.map((row) => `${row.entity} ${row.id}`));
  for (const [moving, tag, fromProject, nowIn, wasIn, now, from] of [
    [sToP.issue.id, 'S to P', projectS.id, inP, inS, 'P', 'S'],
    [pToS.issue.id, 'P to S', projectP.id, inS, inP, 'S', 'P'],
  ] as const) {
    // Who sees the issue now: the project it is in. An old ID, or a reference to the project it left, needs both.
    const inBoth = nowIn.filter((person) => wasIn.includes(person));
    const inNow: readonly ProjectLabel[] = [now];
    const inBothProjects: readonly ProjectLabel[] = [now, from];
    retarget('issue', moving, nowIn, wasIn, inNow);
    for (const row of await db.select().from(comment).where(eq(comment.issueId, moving))) {
      retarget('comment', row.id, nowIn, wasIn, inNow);
    }
    for (const row of await db.select().from(issueGitLink).where(eq(issueGitLink.issueId, moving))) {
      retarget('issue_git_link', row.id, nowIn, wasIn, inNow);
    }
    for (const row of await db.select().from(issueGithub).where(eq(issueGithub.issueId, moving))) {
      retarget('issue_github', row.id, nowIn, wasIn, inNow);
    }
    for (const row of await db.select().from(reaction).where(eq(reaction.issueId, moving))) {
      retarget('reaction', row.id, nowIn, wasIn, inNow);
    }
    for (const row of await db.select().from(issueAlias).where(eq(issueAlias.issueId, moving))) {
      if (!known.has(`issue_alias ${row.id}`)) {
        track('issue_alias', row.id, `alias made by the move ${tag}`, nowIn, { projects: inNow });
      } else if (row.projectId === fromProject) {
        retarget('issue_alias', row.id, inBoth, wasIn, inBothProjects);
      } else {
        retarget('issue_alias', row.id, nowIn, wasIn, inNow);
      }
    }
    for (const row of await db.select().from(activityEvent).where(eq(activityEvent.issueId, moving))) {
      if (known.has(`activity_event ${row.id}`)) retarget('activity_event', row.id, nowIn, wasIn, inNow);
      else track('activity_event', row.id, `activity ${row.kind} made by the move ${tag}`, nowIn, { projects: inNow });
    }
    const refs = await db
      .select({ id: activityEventRef.id, side: activityEventRef.side })
      .from(activityEventRef)
      .innerJoin(activityEvent, eq(activityEvent.id, activityEventRef.activityEventId))
      .where(eq(activityEvent.issueId, moving));
    expect(refs.length, `the move ${tag} writes two references`).toBe(2);
    for (const ref of refs) {
      const from_ = ref.side === 'from';
      track('activity_event_ref', ref.id, `${ref.side} reference of the move ${tag}`, from_ ? inBoth : nowIn, {
        projects: from_ ? inBothProjects : inNow,
      });
    }
  }

  // A relation made by the real mutation: its row, and an Activity entry on each issue with a reference to the other
  // issue. The entries are in the project of their own issue, the references need both projects.
  const [made] = await push(app, owner.userId, workspaceId, [
    {
      name: 'issue_relation.add',
      args: { issue_id: secret.issue.id, related_issue_id: open.issue.id, type: 'duplicate_of' },
    },
  ]);
  expect(made, JSON.stringify(made)).toMatchObject({ status: 'applied' });
  const [madeRelation] = await db
    .select()
    .from(issueRelation)
    .where(and(eq(issueRelation.issueId, secret.issue.id), eq(issueRelation.relatedIssueId, open.issue.id)));
  if (!madeRelation) throw new Error('the relation was not written');
  track('issue_relation', madeRelation.id, 'relation made by issue_relation.add', inS, { projects: ['S', 'P'] });
  for (const [issueId, to, own] of [
    [open.issue.id, inP, 'P'],
    [secret.issue.id, inS, 'S'],
  ] as const) {
    const entries = await db
      .select()
      .from(activityEvent)
      .where(and(eq(activityEvent.issueId, issueId), eq(activityEvent.kind, 'relation_added')));
    expect(entries, `one relation_added entry on the issue in ${own}`).toHaveLength(1);
    for (const entry of entries) {
      track('activity_event', entry.id, `relation_added entry on the issue in ${own}`, to, { projects: [own] });
      for (const ref of await db
        .select()
        .from(activityEventRef)
        .where(eq(activityEventRef.activityEventId, entry.id))) {
        track('activity_event_ref', ref.id, `reference to the other issue of the entry in ${own}`, inS, {
          projects: ['P', 'S'],
        });
      }
    }
  }

  // Relations move with their issues (the ids do not change): the scope follows the issues' projects now.
  retarget('issue_relation', relationOfSToP.id, inP, inS, ['P']);
  retarget('issue_relation', relationOfPToS.id, inS, inP, ['P', 'S']);

  // The other workspace: the outsider's own home, with rows named so that none can pass for W's.
  const otherTeam = await createTeam(db, { workspaceId: otherWorkspaceId, name: 'Team zq-foreign-team' });
  const foreignProject = await createProject(db, {
    teamId: otherTeam.id,
    access: 'public',
    name: 'Foreign zq-foreign-project',
    prefix: 'FRGN',
  });
  const foreign = await createIssue(db, {
    projectId: foreignProject.id,
    creatorId: outsider.userId,
    title: 'Title zq-foreign',
  });
  track('project', foreignProject.id, 'project of workspace X', ['outsider'], {
    workspace: 'X',
    projects: ['X'],
    needles: [foreignProject.name, foreignProject.prefix],
  });
  track('issue', foreign.id, 'issue of workspace X', ['outsider'], {
    workspace: 'X',
    needles: [foreign.title],
    projects: ['X'],
  });
  const foreignFormat = await createGitSettings(db, {
    workspaceId: otherWorkspaceId,
    branchFormat: 'zq-format-x/{key}',
  });
  track('git_settings', foreignFormat.id, 'branch format of workspace X', ['outsider'], {
    workspace: 'X',
    needles: [foreignFormat.branchFormat],
  });
  const foreignGoal = await createInitiative(db, {
    workspaceId: otherWorkspaceId,
    name: 'Foreign zq-foreign-initiative',
    creatorId: outsider.userId,
  });
  track('initiative', foreignGoal.id, 'initiative of workspace X', ['outsider'], {
    workspace: 'X',
    needles: [foreignGoal.name],
  });
  await db.transaction(async (tx) => {
    await changes.upsert(tx, 'initiative', [foreignGoal.id]);
    await changes.upsert(tx, 'git_settings', [foreignFormat.id]);
    await changes.upsert(tx, 'project', [foreignProject.id]);
    await changes.upsert(tx, 'issue', [foreign.id]);
  });

  return {
    app,
    db,
    workspaceId,
    otherWorkspaceId,
    people,
    rows,
    ids: {
      teamT: teamT.id,
      teamB: teamB.id,
      cycleT: cycleOfT.id,
      statusT: statusOfT.id,
      projectP: projectP.id,
      projectS: projectS.id,
      projectA: projectA.id,
      projectB: projectB.id,
      issueP: open.issue.id,
      issueS: secret.issue.id,
      issueA: archived.issue.id,
      issueB: bee.issue.id,
      issueSToP: sToP.issue.id,
      issuePToS: pToS.issue.id,
      commentS: secret.comment.id,
      milestoneS: milestones.S as string,
      updateS: updates.S as string,
      updateCommentS: updateComments.S as string,
      templateS: templates['in-secret'] as string,
      initiativeId: goal.id,
      documentS: documents['in-secret']?.id as string,
      documentTemplateT: documentTemplates['team-t'] as string,
      documentCommentS: documents['in-secret']?.commentId as string,
      documentP: documents['in-open']?.id as string,
      labelId: workspaceLabel.id,
    },
  };
}

/** `text` has no `needle`. A boolean, so a failure doesn't print the whole answer. */
export function expectAbsent(text: string, needle: string, why: string): void {
  expect(text.includes(needle), `${why}: "${needle}" must not be in the answer`).toBe(false);
}

/** `text` has `needle`. */
export function expectPresent(text: string, needle: string, why: string): void {
  expect(text.includes(needle), `${why}: "${needle}" must be in the answer`).toBe(true);
}
