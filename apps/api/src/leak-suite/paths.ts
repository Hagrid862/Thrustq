import type { MutationName } from '@thrustq/shared';

// The inventory the leak suite is guarded by (#211): every route of the OpenAPI contract and every mutation of the
// registry says here what it is for access, and which suite file tests it. `coverage.spec.ts` fails when the contract
// has a route, or the registry a mutation, that is not listed, and when a spec file does not name what it is listed as
// tested in. So a new read route or a new owner action can't ship without somebody deciding where its leak test is.

/**
 * - `public`: needs no session and returns nothing of a workspace (health, sign-in).
 * - `own`: the signed-in person's own data, never another person's or a workspace's (`/auth/me`, sign-out, create, the
 *   person's API tokens: `token-paths.spec.ts` sends them with a token too, and a token is refused on `/api/tokens`).
 * - `token`: the holder of a secret token, not a session (invitations).
 * - `read`: returns workspace data, filtered by the permission rule.
 * - `owner`: owners only (read or write).
 * - `write`: the sync push; every mutation of it is in `MUTATIONS`.
 * - `scaffold`: the example module, in-memory demo data, no workspace data.
 */
export type RouteKind = 'public' | 'own' | 'token' | 'read' | 'owner' | 'write' | 'scaffold';

export interface RouteEntry {
  readonly kind: RouteKind;
  /** The suite file that names this route in the title of its tests. */
  readonly testedIn:
    | 'pull-paths.spec.ts'
    | 'rest-paths.spec.ts'
    | 'owner-actions.spec.ts'
    | 'access-loss.spec.ts'
    | 'token-paths.spec.ts'
    | null;
}

export const ROUTES: Readonly<Record<string, RouteEntry>> = {
  'GET /api/health': { kind: 'public', testedIn: null },
  'POST /api/auth/sign-in': { kind: 'public', testedIn: null },
  'POST /api/auth/sign-in/confirm': { kind: 'public', testedIn: null },
  'POST /api/auth/sign-out': { kind: 'public', testedIn: null },
  'GET /api/auth/me': { kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'POST /api/workspaces': { kind: 'own', testedIn: null },
  'POST /api/tokens': { kind: 'own', testedIn: 'token-paths.spec.ts' },
  'GET /api/tokens': { kind: 'own', testedIn: 'token-paths.spec.ts' },
  'DELETE /api/tokens/{tokenId}': { kind: 'own', testedIn: 'token-paths.spec.ts' },
  'POST /api/sync/pull': { kind: 'read', testedIn: 'pull-paths.spec.ts' },
  'POST /api/sync/push': { kind: 'write', testedIn: 'owner-actions.spec.ts' },
  'GET /api/workspaces/{workspaceId}/export': { kind: 'owner', testedIn: 'rest-paths.spec.ts' },
  'GET /api/workspaces/{workspaceId}/members/{userId}/removal-impact': {
    kind: 'owner',
    testedIn: 'owner-actions.spec.ts',
  },
  'GET /api/teams/{teamId}/members/{userId}/removal-impact': { kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/projects/{projectId}/access-impact': { kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'GET /api/invitations': { kind: 'owner', testedIn: 'rest-paths.spec.ts' },
  'POST /api/invitations': { kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/invitations/link': { kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'DELETE /api/invitations/{invitationId}': { kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/invitations/lookup': { kind: 'token', testedIn: 'rest-paths.spec.ts' },
  'POST /api/invitations/accept': { kind: 'token', testedIn: 'rest-paths.spec.ts' },
  'GET /api/examples/{id}': { kind: 'scaffold', testedIn: null },
  'POST /api/examples': { kind: 'scaffold', testedIn: null },
};

/**
 * - `member`: any member who can see the project the mutation names (issues, comments, labels): a hidden project is
 *   `not_found`, tested in `owner-actions.spec.ts` ("writes under a hidden project").
 * - `own`: only the person's own rows (saved views, markers). Another person's saved view is `not_found`; another
 *   person's marker is a no-op that writes nothing, so nobody learns whom an issue is assigned to. An issue they
 *   can't see is `not_found` for `assignment.mark_seen`.
 * - `owner`: owners only, in the matrix of `owner-cases.ts`.
 * - `not_built`: registered, no handler yet (push answers `unknown_mutation`); it must be classified when it ships.
 */
export type MutationKind = 'member' | 'own' | 'owner' | 'not_built';

export const MUTATIONS: Readonly<Record<MutationName, MutationKind>> = {
  'issue.create': 'member',
  'issue.set_title': 'member',
  'issue.set_description': 'member',
  'issue.set_status': 'member',
  'issue.set_priority': 'member',
  'issue.set_assignee': 'member',
  'issue.set_due_date': 'member',
  'issue.set_parent': 'member',
  'issue.move': 'member',
  'issue.add_label': 'member',
  'issue.remove_label': 'member',
  'comment.create': 'member',
  'comment.edit': 'member',
  'comment.delete': 'member',
  'label.create': 'member',
  'assignment.mark_seen': 'own',
  'assignment.mark_all_seen': 'own',
  'saved_view.create': 'own',
  'saved_view.update': 'own',
  'saved_view.delete': 'own',
  'workspace.rename': 'owner',
  'workspace_member.set_role': 'owner',
  'workspace_member.remove': 'owner',
  'team.create': 'owner',
  'team.rename': 'owner',
  'team_member.add': 'owner',
  'team_member.remove': 'owner',
  'project.create': 'owner',
  'project.rename': 'owner',
  'project.set_access': 'owner',
  'project.archive': 'owner',
  'project_member.add': 'owner',
  'project_member.remove': 'owner',
};
