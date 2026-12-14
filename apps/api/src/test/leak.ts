import { HttpException, HttpStatus } from '@nestjs/common';
import { apiErrorSchema } from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import { expect } from 'vitest';
import type { Client } from '../database/database.js';
import {
  type Comment,
  type Issue,
  type Project,
  type Team,
  type Workspace,
  workspaceMember,
} from '../database/schema.js';
import type { Actor } from '../permission/permission.service.js';
import {
  createComment,
  createIssue,
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
  nextSequence,
} from './factories.js';

// The leak test for read paths (issue #64). Every path that returns workspace data gets one:
//
//   const fixture = await createLeakFixture(database.db);
//   await expectNoLeak(fixture, (viewer) => service.findIssue(database.db, viewer.actor, fixture.private.issue.id), {
//     targets: ['private'],
//   });
//
// The fixture is one workspace with a team, a public and a private project, an issue with a comment in each, and one
// person per kind of access. `expectNoLeak` runs the read as each of them and checks that the answer names nothing
// from a project that person can't see, and is "not found" when it throws.

export type LeakTarget = 'public' | 'private';

/** What the fixture made for one project: the rows a leak would show. */
export interface LeakProject {
  readonly project: Project;
  readonly issue: Issue;
  readonly comment: Comment;
}

export interface LeakViewer {
  /** For test names: "team member", "removed member", … */
  readonly name: string;
  readonly actor: Actor;
  /** Which of the fixture's projects this person may see. */
  readonly sees: Readonly<Record<LeakTarget, boolean>>;
}

export interface LeakFixture {
  readonly workspace: Workspace;
  readonly team: Team;
  readonly public: LeakProject;
  readonly private: LeakProject;
  readonly viewers: {
    /** A current owner, in no team: sees both. */
    readonly owner: LeakViewer;
    /** In the team, not a project member: the public project only. */
    readonly teamMember: LeakViewer;
    /** In the team and a member of the private project: both. */
    readonly projectMember: LeakViewer;
    /** In the workspace, in no team: nothing. */
    readonly nonMember: LeakViewer;
    /**
     * A former owner who is still in the team and the private project (the removal that should have deleted those
     * rows didn't): nothing, because `removed_at` alone takes access away.
     */
    readonly removedMember: LeakViewer;
    /** An owner of another workspace, acting in this one: nothing. */
    readonly outsider: LeakViewer;
    /** The same person, acting in their own workspace but naming this workspace's rows: nothing. */
    readonly outsiderAtHome: LeakViewer;
  };
}

export async function createLeakFixture(db: Client): Promise<LeakFixture> {
  const workspace = await createWorkspace(db);
  const workspaceId = workspace.id;
  const owner = await createWorkspaceMember(db, { workspaceId, role: 'owner' });
  const team = await createTeam(db, { workspaceId });
  const leakProject = async (access: LeakTarget): Promise<LeakProject> => {
    const n = nextSequence();
    const project = await createProject(db, { teamId: team.id, access, name: `Leak ${access} project ${n}` });
    const issue = await createIssue(db, { projectId: project.id, creatorId: owner.userId, title: `Leak issue ${n}` });
    const comment = await createComment(db, { issueId: issue.id, authorId: owner.userId, body: `Leak comment ${n}` });
    return { project, issue, comment };
  };
  const publicProject = await leakProject('public');
  const privateProject = await leakProject('private');

  const teamMember = await createTeamMember(db, { teamId: team.id });
  const projectMember = await createProjectMember(db, { projectId: privateProject.project.id });
  const nonMember = await createWorkspaceMember(db, { workspaceId });
  const removed = await createProjectMember(db, { projectId: privateProject.project.id });
  await db
    .update(workspaceMember)
    .set({ role: 'owner', removedAt: new Date() })
    .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, removed.userId)));
  const outsider = await createWorkspaceMember(db, { role: 'owner' });

  const viewer = (name: string, userId: string, sees: Record<LeakTarget, boolean>, inWorkspace = workspaceId) => ({
    name,
    actor: { userId, workspaceId: inWorkspace },
    sees,
  });
  const both = { public: true, private: true };
  const none = { public: false, private: false };
  return {
    workspace,
    team,
    public: publicProject,
    private: privateProject,
    viewers: {
      owner: viewer('owner', owner.userId, both),
      teamMember: viewer('team member', teamMember.userId, { public: true, private: false }),
      projectMember: viewer('project member', projectMember.userId, both),
      nonMember: viewer('workspace member outside the team', nonMember.userId, none),
      removedMember: viewer('removed member', removed.userId, none),
      outsider: viewer('owner of another workspace', outsider.userId, none),
      outsiderAtHome: viewer('owner of another workspace, in it', outsider.userId, none, outsider.workspaceId),
    },
  };
}

/** Strings that appear in any answer that shows the project or a row under it. */
export function leakMarkers(target: LeakProject): string[] {
  const { project, issue, comment } = target;
  return [project.id, project.name, project.prefix, issue.id, issue.title, comment.id, comment.body];
}

/** True for every way the API says "not found": Nest's exception, an HTTP 404, or the `not_found` error code. */
export function isNotFound(error: unknown): boolean {
  if (error instanceof HttpException) return error.getStatus() === HttpStatus.NOT_FOUND;
  if (typeof error !== 'object' || error === null) return false;
  const { status, statusCode, code } = error as Record<string, unknown>;
  return status === HttpStatus.NOT_FOUND || statusCode === HttpStatus.NOT_FOUND || code === 'not_found';
}

/** An HTTP response as supertest gives it: a status and a parsed body. */
interface HttpAnswer {
  readonly status: number;
  readonly body: unknown;
}

function isHttpAnswer(value: unknown): value is HttpAnswer {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>).status === 'number' &&
    'body' in value
  );
}

/**
 * Whether an answer is an HTTP error, and if so whether it is "not found": a response with a status of 400 or more
 * (only 404 is), or the API's error body on its own, from a caller that returned `response.body` (only `not_found`).
 * Null when the answer is not an error.
 */
function httpError(value: unknown): { notFound: boolean } | null {
  if (isHttpAnswer(value)) return value.status >= 400 ? { notFound: value.status === HttpStatus.NOT_FOUND } : null;
  const body = apiErrorSchema.safeParse(value);
  return body.success ? { notFound: body.data.code === 'not_found' } : null;
}

function serialize(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  return JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? item.toString() : item)) ?? '';
}

export interface ExpectNoLeakOptions {
  /**
   * The projects the read is about. A viewer who may see one must get an answer that names it, so a read that
   * returns nothing to everyone can't pass. Default: both, as for a list.
   */
  readonly targets?: readonly LeakTarget[];
}

/**
 * Runs `read` as every viewer of the fixture and checks that:
 * - nobody gets anything (an id, name, prefix, title or body) from a project they can't see, thrown errors included;
 * - an error thrown to a viewer is "not found", never forbidden or anything that confirms the row exists;
 * - a viewer who may see a target gets an answer that names it.
 *
 * `read` returns what the caller would receive: a service's result, or an HTTP response (supertest's, with `status`
 * and `body`). An HTTP error counts like a thrown one: it must be a 404 `not_found`. A 403, 400 or 500 fails, so an
 * answer that refuses without leaking a marker can't pass as "no leak". Return the whole response rather than only
 * its body, so the status is checked too.
 */
export async function expectNoLeak(
  fixture: LeakFixture,
  read: (viewer: LeakViewer) => Promise<unknown>,
  options: ExpectNoLeakOptions = {},
): Promise<void> {
  const targets = options.targets ?? (['public', 'private'] as const);
  for (const viewer of Object.values(fixture.viewers)) {
    let answer: string;
    let threw = false;
    try {
      const value = await read(viewer);
      const failed = httpError(value);
      if (failed) {
        threw = true;
        expect(
          failed.notFound,
          `${viewer.name}: the read answered an HTTP error other than "not found": ${serialize(value)}`,
        ).toBe(true);
      }
      answer = serialize(isHttpAnswer(value) ? value.body : value);
    } catch (error) {
      threw = true;
      expect(isNotFound(error), `${viewer.name}: the read threw something other than "not found": ${error}`).toBe(true);
      answer = serialize(error);
    }
    for (const target of ['public', 'private'] as const) {
      const markers = leakMarkers(fixture[target]);
      if (!viewer.sees[target]) {
        for (const marker of markers) {
          expect(answer, `${viewer.name} must not see the ${target} project`).not.toContain(marker);
        }
      } else if (targets.includes(target)) {
        expect(threw, `${viewer.name} may see the ${target} project, but the read failed`).toBe(false);
        expect(
          markers.some((marker) => answer.includes(marker)),
          `${viewer.name} may see the ${target} project, but the answer doesn't show it`,
        ).toBe(true);
      }
    }
  }
}
