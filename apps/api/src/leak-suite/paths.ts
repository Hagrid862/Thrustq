import type { MutationName } from '@thrustq/shared';

// The inventory the leak suite is guarded by (#211): every route of the OpenAPI contract and every mutation of the
// registry says here what it is for access, and which suite file tests it. `coverage.spec.ts` fails when the contract
// has a route, or the registry a mutation, that is not listed, and when a spec file does not name what it is listed as
// tested in. So a new read route or a new owner action can't ship without somebody deciding where its leak test is.

/**
 * - `public`: needs no session and returns nothing of a workspace (health, sign-in).
 * - `own`: the signed-in person's own data, never another person's or a workspace's (`/auth/me`, sign-out, create, the
 *   person's API tokens: `token-reach.spec.ts` sends them with a token too: only `GET /api/tokens/self` opens).
 * - `token`: the holder of a secret token, not a session (invitations).
 * - `read`: returns workspace data, filtered by the permission rule.
 * - `owner`: owners only (read or write).
 * - `write`: the sync push and the issue write endpoints (#405); every mutation of them is in `MUTATIONS`.
 * - `scaffold`: the example module, in-memory demo data, no workspace data.
 */
export type RouteKind = 'public' | 'own' | 'token' | 'read' | 'owner' | 'write' | 'scaffold';

/**
 * What an API token (#404) may do on a route. Tokens are deny-by-default, so `cookie` is the normal case.
 * - `public`: `@Public()`: needs no person at all, and the `Authorization` header is never read.
 * - `cookie`: the browser session only. Any token is refused with 403 before anything is looked up.
 * - `read`: `@AllowApiToken('read')`, any valid token.
 * - `read_write`: `@AllowApiToken('read_write')`, a token made with that scope.
 * `token-reach.spec.ts` checks this against the decorators on the controllers and against the running API.
 */
export type TokenReach = 'public' | 'cookie' | 'read' | 'read_write';

export interface RouteEntry {
  readonly kind: RouteKind;
  /** What an API token may do here. A new route is `cookie` until somebody opens it, here and on the handler. */
  readonly reach: TokenReach;
  /** The suite file that names this route in the title of its tests. */
  readonly testedIn:
    | 'pull-paths.spec.ts'
    | 'rest-paths.spec.ts'
    | 'owner-actions.spec.ts'
    | 'access-loss.spec.ts'
    | 'token-reach.spec.ts'
    | 'issue-api-paths.spec.ts'
    | 'resource-api-paths.spec.ts'
    | 'mcp-paths.spec.ts'
    | 'workspaces.spec.ts'
    | null;
}

export const ROUTES: Readonly<Record<string, RouteEntry>> = {
  'GET /api/health': { reach: 'public', kind: 'public', testedIn: null },
  // The hosted MCP endpoint (#713): every tool call is a request to the issue API with the caller's token.
  'POST /api/mcp': { reach: 'read', kind: 'read', testedIn: 'mcp-paths.spec.ts' },
  'POST /api/auth/sign-in': { reach: 'public', kind: 'public', testedIn: null },
  'POST /api/auth/sign-in/confirm': { reach: 'public', kind: 'public', testedIn: null },
  'POST /api/auth/sign-in/link': { reach: 'public', kind: 'public', testedIn: null },
  'POST /api/auth/sign-out': { reach: 'public', kind: 'public', testedIn: null },
  'GET /api/auth/me': { reach: 'read', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  // The person's own sessions (#700): where they are signed in, ending one and ending all. Never a token's.
  'GET /api/auth/sessions': { reach: 'cookie', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'DELETE /api/auth/sessions': { reach: 'cookie', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'DELETE /api/auth/sessions/{sessionId}': { reach: 'cookie', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  // Web push (#704): the person's own browsers. Never a token's: it must not point push at an address of its own.
  'GET /api/push/config': { reach: 'cookie', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'PUT /api/push/subscriptions': { reach: 'cookie', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'DELETE /api/push/subscriptions': { reach: 'cookie', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  // Push to the mobile app's devices, which sign in with a token. A device token only ever goes to Apple or Google.
  'GET /api/push/devices/config': { reach: 'read', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'PUT /api/push/devices': { reach: 'read_write', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'DELETE /api/push/devices': { reach: 'read_write', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'POST /api/workspaces': { reach: 'cookie', kind: 'own', testedIn: null },
  'POST /api/tokens': { reach: 'cookie', kind: 'own', testedIn: 'token-reach.spec.ts' },
  'GET /api/tokens': { reach: 'cookie', kind: 'own', testedIn: 'token-reach.spec.ts' },
  'GET /api/tokens/self': { reach: 'read', kind: 'own', testedIn: 'token-reach.spec.ts' },
  'DELETE /api/tokens/self': { reach: 'read', kind: 'own', testedIn: 'token-reach.spec.ts' },
  'DELETE /api/tokens/{tokenId}': { reach: 'cookie', kind: 'own', testedIn: 'token-reach.spec.ts' },
  'POST /api/sync/pull': { reach: 'cookie', kind: 'read', testedIn: 'pull-paths.spec.ts' },
  'POST /api/sync/push': { reach: 'cookie', kind: 'write', testedIn: 'owner-actions.spec.ts' },
  // Events without data, told only of the person's own rows.
  'GET /api/live': { reach: 'cookie', kind: 'read', testedIn: 'rest-paths.spec.ts' },
  'GET /api/workspaces/{workspaceId}/trash': { reach: 'read', kind: 'read', testedIn: 'issue-api-paths.spec.ts' },
  // Emptying the trash early (#776): owners only.
  'POST /api/workspaces/{workspaceId}/trash/purge': {
    reach: 'cookie',
    kind: 'owner',
    testedIn: 'owner-actions.spec.ts',
  },
  // Avatars and workspace logos (#700).
  'PUT /api/me/avatar': { reach: 'cookie', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'DELETE /api/me/avatar': { reach: 'cookie', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'PUT /api/workspaces/{workspaceId}/logo': { reach: 'cookie', kind: 'owner', testedIn: 'rest-paths.spec.ts' },
  'DELETE /api/workspaces/{workspaceId}/logo': { reach: 'cookie', kind: 'owner', testedIn: 'rest-paths.spec.ts' },
  'GET /api/pictures/{pictureId}': { reach: 'cookie', kind: 'read', testedIn: 'rest-paths.spec.ts' },
  // Attached files (#701). Open to tokens since #713.
  'POST /api/issues/{issueId}/attachments': { reach: 'read_write', kind: 'write', testedIn: 'rest-paths.spec.ts' },
  'POST /api/workspaces/{workspaceId}/attachments': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'rest-paths.spec.ts',
  },
  // The owner's list of files (#776).
  'GET /api/workspaces/{workspaceId}/attachments': {
    reach: 'cookie',
    kind: 'owner',
    testedIn: 'owner-actions.spec.ts',
  },
  'GET /api/attachments/{attachmentId}': { reach: 'read', kind: 'read', testedIn: 'rest-paths.spec.ts' },
  'DELETE /api/attachments/{attachmentId}': { reach: 'read_write', kind: 'write', testedIn: 'rest-paths.spec.ts' },
  // Documents (#710): their files, history and trash. Everything else of them is sync.
  'POST /api/documents/{documentId}/attachments': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'rest-paths.spec.ts',
  },
  'GET /api/documents/{documentId}/versions': { reach: 'read', kind: 'read', testedIn: 'rest-paths.spec.ts' },
  'GET /api/documents/{documentId}/versions/{versionId}': {
    reach: 'read',
    kind: 'read',
    testedIn: 'rest-paths.spec.ts',
  },
  'GET /api/workspaces/{workspaceId}/documents/trash': {
    reach: 'read',
    kind: 'read',
    testedIn: 'rest-paths.spec.ts',
  },
  'GET /api/workspaces/{workspaceId}/export': { reach: 'cookie', kind: 'owner', testedIn: 'rest-paths.spec.ts' },
  'GET /api/workspaces/{workspaceId}/members/{userId}/removal-impact': {
    reach: 'cookie',
    kind: 'owner',
    testedIn: 'owner-actions.spec.ts',
  },
  'GET /api/teams/{teamId}/members/{userId}/removal-impact': {
    reach: 'cookie',
    kind: 'owner',
    testedIn: 'owner-actions.spec.ts',
  },
  'POST /api/projects/{projectId}/access-impact': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'GET /api/projects/{projectId}/members/{userId}/removal-impact': {
    reach: 'cookie',
    kind: 'owner',
    testedIn: 'owner-actions.spec.ts',
  },
  // The import from GitHub and Linear (#57): owners only, browser session only. A token can't hand in a source's token
  // or start an import.
  'GET /api/imports': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/imports': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'GET /api/imports/{importId}': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/imports/{importId}/scan': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/imports/{importId}/start': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/imports/{importId}/cancel': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'GET /api/invitations': { reach: 'cookie', kind: 'owner', testedIn: 'rest-paths.spec.ts' },
  'POST /api/invitations': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/invitations/link': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'DELETE /api/invitations/{invitationId}': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/invitations/lookup': { reach: 'public', kind: 'token', testedIn: 'rest-paths.spec.ts' },
  'POST /api/invitations/accept': { reach: 'cookie', kind: 'token', testedIn: 'rest-paths.spec.ts' },
  // Webhook management (#440): owners only, browser session only. A token can't make, list, change or delete a webhook, or
  // read a secret: a leaked token must not be able to point a webhook at an address of its own.
  'POST /api/webhooks': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'GET /api/webhooks': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'PATCH /api/webhooks/{webhookId}': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'DELETE /api/webhooks/{webhookId}': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/webhooks/{webhookId}/rotate-secret': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  // The delivery log, the test event, the redelivery and the takeover of a webhook (#446): the same rule, cookie only.
  'GET /api/webhooks/{webhookId}/deliveries': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/webhooks/{webhookId}/ping': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/webhooks/{webhookId}/deliveries/{deliveryId}/redeliver': {
    reach: 'cookie',
    kind: 'owner',
    testedIn: 'owner-actions.spec.ts',
  },
  'POST /api/webhooks/{webhookId}/take-over': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  // The GitHub integration (#693): the settings are owners only, browser session only. The webhook itself is public and
  // proven by GitHub's signature: it answers with nothing of the workspace.
  'GET /api/integrations/github': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/integrations/github': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'PATCH /api/integrations/github': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'DELETE /api/integrations/github': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/integrations/github/rotate-secret': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  // The GitHub App: settings for owners, a person's own GitHub account, and a webhook proven by GitHub's signature.
  'GET /api/integrations/github-app': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'PATCH /api/integrations/github-app': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'DELETE /api/integrations/github-app': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/integrations/github-app/manifest': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/integrations/github-app/conversion': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/integrations/github-app/take-over': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'GET /api/integrations/github-app/installations': {
    reach: 'cookie',
    kind: 'owner',
    testedIn: 'owner-actions.spec.ts',
  },
  'POST /api/integrations/github-app/syncs': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/integrations/github-app/syncs/{syncId}/resume': {
    reach: 'cookie',
    kind: 'owner',
    testedIn: 'owner-actions.spec.ts',
  },
  'DELETE /api/integrations/github-app/syncs/{syncId}': {
    reach: 'cookie',
    kind: 'owner',
    testedIn: 'owner-actions.spec.ts',
  },
  'GET /api/me/github-account': { reach: 'cookie', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'POST /api/me/github-account': { reach: 'cookie', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'DELETE /api/me/github-account': { reach: 'cookie', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'POST /api/me/github-account/authorize': { reach: 'cookie', kind: 'own', testedIn: 'rest-paths.spec.ts' },
  'POST /api/integrations/github-app/{workspaceId}/webhook': {
    reach: 'public',
    kind: 'token',
    testedIn: 'rest-paths.spec.ts',
  },
  // The Sentry integration (#707): settings for owners, and a webhook proven by Sentry's signature.
  'GET /api/integrations/sentry': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'PUT /api/integrations/sentry': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'DELETE /api/integrations/sentry': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/integrations/sentry/{integrationId}/webhook': {
    reach: 'public',
    kind: 'token',
    testedIn: 'rest-paths.spec.ts',
  },
  'PUT /api/git/settings': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'GET /api/teams/{teamId}/git-automation': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'PUT /api/teams/{teamId}/git-automation': { reach: 'cookie', kind: 'owner', testedIn: 'owner-actions.spec.ts' },
  'POST /api/integrations/github/{integrationId}/webhook': {
    reach: 'public',
    kind: 'token',
    testedIn: 'rest-paths.spec.ts',
  },
  'POST /api/integrations/gitlab/{integrationId}/webhook': {
    reach: 'public',
    kind: 'token',
    testedIn: 'rest-paths.spec.ts',
  },
  // The one-click unsubscribe of the email digest (#445): a signed token, no session, and nothing but `{ status }` back.
  'POST /api/notifications/unsubscribe': { reach: 'public', kind: 'token', testedIn: 'rest-paths.spec.ts' },
  // The issue endpoints for tokens and agents (#405). Reads open to any token, writes to a `read_write` token.
  'GET /api/workspaces/{workspaceId}/issues': { reach: 'read', kind: 'read', testedIn: 'issue-api-paths.spec.ts' },
  'POST /api/workspaces/{workspaceId}/issues': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'issue-api-paths.spec.ts',
  },
  'POST /api/workspaces/{workspaceId}/labels': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'issue-api-paths.spec.ts',
  },
  // A team's new status (#776), for the importers: owners and admins, as in the settings.
  'POST /api/workspaces/{workspaceId}/teams/{teamId}/statuses': {
    reach: 'read_write',
    kind: 'owner',
    testedIn: 'owner-actions.spec.ts',
  },
  'GET /api/workspaces/{workspaceId}/teams': { reach: 'read', kind: 'read', testedIn: 'issue-api-paths.spec.ts' },
  'GET /api/workspaces/{workspaceId}/projects': { reach: 'read', kind: 'read', testedIn: 'issue-api-paths.spec.ts' },
  'GET /api/workspaces/{workspaceId}/cycles': { reach: 'read', kind: 'read', testedIn: 'issue-api-paths.spec.ts' },
  'GET /api/workspaces/{workspaceId}/members': { reach: 'read', kind: 'read', testedIn: 'issue-api-paths.spec.ts' },
  'GET /api/workspaces/{workspaceId}/labels': { reach: 'read', kind: 'read', testedIn: 'issue-api-paths.spec.ts' },
  'GET /api/workspaces/{workspaceId}/statuses': { reach: 'read', kind: 'read', testedIn: 'issue-api-paths.spec.ts' },
  'GET /api/workspaces/{workspaceId}/search': { reach: 'read', kind: 'read', testedIn: 'issue-api-paths.spec.ts' },
  'GET /api/issues/{idOrKey}': { reach: 'read', kind: 'read', testedIn: 'issue-api-paths.spec.ts' },
  'GET /api/issues/{idOrKey}/comments': { reach: 'read', kind: 'read', testedIn: 'issue-api-paths.spec.ts' },
  'GET /api/issues/{idOrKey}/activity': { reach: 'read', kind: 'read', testedIn: 'issue-api-paths.spec.ts' },
  'PATCH /api/issues/{idOrKey}': { reach: 'read_write', kind: 'write', testedIn: 'issue-api-paths.spec.ts' },
  'POST /api/issues/{idOrKey}/labels': { reach: 'read_write', kind: 'write', testedIn: 'issue-api-paths.spec.ts' },
  'DELETE /api/issues/{idOrKey}/labels/{labelId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'issue-api-paths.spec.ts',
  },
  'POST /api/issues/{idOrKey}/relations': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'issue-api-paths.spec.ts',
  },
  'DELETE /api/issues/{idOrKey}/relations/{relationId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'issue-api-paths.spec.ts',
  },
  'POST /api/issues/{idOrKey}/comments': { reach: 'read_write', kind: 'write', testedIn: 'issue-api-paths.spec.ts' },
  'PUT /api/issues/{idOrKey}/comments/{commentId}/resolution': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'issue-api-paths.spec.ts',
  },
  'DELETE /api/issues/{idOrKey}/comments/{commentId}/resolution': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'issue-api-paths.spec.ts',
  },
  'PUT /api/issues/{idOrKey}/reactions/{emoji}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'issue-api-paths.spec.ts',
  },
  'DELETE /api/issues/{idOrKey}/reactions/{emoji}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'issue-api-paths.spec.ts',
  },
  // The Inbox for tokens and agents (#439): the caller's own notifications, never one about an issue they can't see.
  'GET /api/workspaces/{workspaceId}/notifications': {
    reach: 'read',
    kind: 'read',
    testedIn: 'issue-api-paths.spec.ts',
  },
  'POST /api/notifications/read': { reach: 'read_write', kind: 'write', testedIn: 'issue-api-paths.spec.ts' },
  // The switcher's unread counts (#716): only the workspaces the caller is in now.
  'GET /api/notifications/unread': { reach: 'cookie', kind: 'read', testedIn: 'workspaces.spec.ts' },
  'GET /api/examples/{id}': { reach: 'cookie', kind: 'scaffold', testedIn: null },
  'POST /api/examples': { reach: 'cookie', kind: 'scaffold', testedIn: null },
  // Everything around issues (#713): each is its mutation's rule for writes and the pull's filter for reads.
  'DELETE /api/issues/{idOrKey}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'GET /api/workspaces/{workspaceId}/documents': {
    reach: 'read',
    kind: 'read',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'POST /api/workspaces/{workspaceId}/documents': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/documents/{documentId}': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'PATCH /api/documents/{documentId}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'DELETE /api/documents/{documentId}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'PUT /api/documents/{documentId}/location': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'POST /api/documents/{documentId}/restore': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/documents/{documentId}/reactions/{emoji}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/documents/{documentId}/reactions/{emoji}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/documents/{documentId}/comments': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'POST /api/documents/{documentId}/comments': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PATCH /api/document-comments/{commentId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/document-comments/{commentId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/document-comments/{commentId}/resolution': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/document-comments/{commentId}/resolution': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/document-comments/{commentId}/reactions/{emoji}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/document-comments/{commentId}/reactions/{emoji}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/workspaces/{workspaceId}/initiatives': {
    reach: 'read',
    kind: 'read',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'POST /api/workspaces/{workspaceId}/initiatives': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/initiatives/{initiativeId}': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'PATCH /api/initiatives/{initiativeId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/initiatives/{initiativeId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/initiatives/{initiativeId}/projects/{projectId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/initiatives/{initiativeId}/projects/{projectId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/initiatives/{initiativeId}/updates': {
    reach: 'read',
    kind: 'read',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'POST /api/initiatives/{initiativeId}/updates': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PATCH /api/initiative-updates/{updateId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/initiative-updates/{updateId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'POST /api/issues/{idOrKey}/restore': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'PUT /api/issues/{idOrKey}/archive': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'DELETE /api/issues/{idOrKey}/archive': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'POST /api/issues/{idOrKey}/duplicate': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/issues/{idOrKey}/duplicate-of': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PATCH /api/issues/{idOrKey}/comments/{commentId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/issues/{idOrKey}/comments/{commentId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/issues/{idOrKey}/reminder': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'DELETE /api/issues/{idOrKey}/reminder': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/issues/{idOrKey}/subscription': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/issues/{idOrKey}/subscription': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/issues/{idOrKey}/attachments': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'GET /api/documents/{documentId}/attachments': {
    reach: 'read',
    kind: 'read',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/issues/{idOrKey}/git-links': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'PUT /api/notifications/{notificationId}/snooze': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/notifications/{notificationId}/read': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/notifications/{notificationId}/archived': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/notifications/{notificationId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/projects/{projectId}': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'PATCH /api/projects/{projectId}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'GET /api/projects/{projectId}/milestones': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'POST /api/projects/{projectId}/milestones': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PATCH /api/milestones/{milestoneId}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'DELETE /api/milestones/{milestoneId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/projects/{projectId}/updates': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'POST /api/projects/{projectId}/updates': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PATCH /api/project-updates/{updateId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/project-updates/{updateId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/project-updates/{updateId}/comments': {
    reach: 'read',
    kind: 'read',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'POST /api/project-updates/{updateId}/comments': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PATCH /api/project-update-comments/{commentId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/project-update-comments/{commentId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/project-updates/{updateId}/reactions': {
    reach: 'read',
    kind: 'read',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/project-updates/{updateId}/reactions/{emoji}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/project-updates/{updateId}/reactions/{emoji}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/workspaces/{workspaceId}/teams/{teamId}': {
    reach: 'read',
    kind: 'read',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PATCH /api/workspaces/{workspaceId}/teams/{teamId}/settings': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PATCH /api/workspaces/{workspaceId}/teams/{teamId}/statuses/{statusId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/workspaces/{workspaceId}/teams/{teamId}/statuses/{statusId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/workspaces/{workspaceId}/teams/{teamId}/statuses/order': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/cycles/{cycleId}': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'GET /api/cycles/{cycleId}/progress': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'PATCH /api/cycles/{cycleId}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'POST /api/cycles/{cycleId}/end': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'PATCH /api/labels/{labelId}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  // Projects, teams, their members, moves and label removal.
  'DELETE /api/labels/{labelId}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'POST /api/labels/{labelId}/merge': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'POST /api/issues/{idOrKey}/move': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'POST /api/workspaces/{workspaceId}/projects': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/projects/{projectId}/archive': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/projects/{projectId}/archive': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/projects/{projectId}/members': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'PUT /api/projects/{projectId}/members/{userId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/projects/{projectId}/members/{userId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'POST /api/workspaces/{workspaceId}/teams': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PATCH /api/workspaces/{workspaceId}/teams/{teamId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/workspaces/{workspaceId}/teams/{teamId}/members': {
    reach: 'read',
    kind: 'read',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'PUT /api/workspaces/{workspaceId}/teams/{teamId}/members/{userId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'DELETE /api/workspaces/{workspaceId}/teams/{teamId}/members/{userId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/workspaces/{workspaceId}/templates': {
    reach: 'read',
    kind: 'read',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'POST /api/workspaces/{workspaceId}/templates': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/templates/{templateId}': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'PATCH /api/templates/{templateId}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'DELETE /api/templates/{templateId}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'GET /api/workspaces/{workspaceId}/views': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'POST /api/workspaces/{workspaceId}/views': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/views/{viewId}': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'PATCH /api/views/{viewId}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'DELETE /api/views/{viewId}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'GET /api/workspaces/{workspaceId}/dashboards': {
    reach: 'read',
    kind: 'read',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'POST /api/workspaces/{workspaceId}/dashboards': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
  'GET /api/dashboards/{dashboardId}': { reach: 'read', kind: 'read', testedIn: 'resource-api-paths.spec.ts' },
  'PATCH /api/dashboards/{dashboardId}': { reach: 'read_write', kind: 'write', testedIn: 'resource-api-paths.spec.ts' },
  'DELETE /api/dashboards/{dashboardId}': {
    reach: 'read_write',
    kind: 'write',
    testedIn: 'resource-api-paths.spec.ts',
  },
};

/**
 * - `member`: any member who can see the project the mutation names (issues, comments, labels, a project's overview,
 *   milestones and updates, the projects of an initiative, a team's issue templates, documents; an initiative and its updates are
 *   every member's): a hidden project is
 *   `not_found`, tested in `owner-actions.spec.ts` ("writes under a hidden project").
 * - `own`: only the person's own rows (saved views, which a team that a person shares one with may name but not change, markers, notifications, subscriptions, preferences). Another person's saved view is `not_found`; another
 *   person's marker is a no-op that writes nothing, so nobody learns whom an issue is assigned to. An issue they
 *   can't see is `not_found` for `assignment.mark_seen`.
 * - `owner`: not for plain members or guests, in the matrix of `owner-cases.ts`. Which of them admins may do too is
 *   in docs/architecture/permissions.md and tested in `roles.spec.ts`.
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
  'issue.delete': 'member',
  'issue.restore': 'member',
  'issue.archive': 'member',
  'issue.unarchive': 'member',
  'team.set_lifecycle_settings': 'owner',
  'issue.set_parent': 'member',
  'issue.set_cycle': 'member',
  'issue.set_milestone': 'member',
  'issue.set_estimate': 'member',
  'issue.snooze': 'member',
  'issue.mark_duplicate': 'member',
  'project.set_overview': 'member',
  'milestone.create': 'member',
  'milestone.update': 'member',
  'milestone.delete': 'member',
  'project_update.create': 'member',
  'project_update.edit': 'member',
  'project_update.delete': 'member',
  'initiative.create': 'member',
  'initiative.update': 'member',
  'initiative.delete': 'member',
  'initiative.add_project': 'member',
  'initiative.remove_project': 'member',
  'initiative.subscribe': 'member',
  'initiative.unsubscribe': 'member',
  'initiative_update.create': 'member',
  'initiative_update.edit': 'member',
  'initiative_update.delete': 'member',
  'project_update_comment.create': 'member',
  'project_update_comment.edit': 'member',
  'project_update_comment.delete': 'member',
  'project_update_reaction.add': 'member',
  'project_update_reaction.remove': 'member',
  'document.subscribe': 'member',
  'document.unsubscribe': 'member',
  'document_template.create': 'member',
  'document_template.update': 'member',
  'document_template.delete': 'member',
  'issue_template.create': 'member',
  'issue_template.update': 'member',
  'issue_template.delete': 'member',
  'issue.move': 'member',
  'issue.add_label': 'member',
  'issue.remove_label': 'member',
  'issue_relation.add': 'member',
  'issue_relation.remove': 'member',
  'comment.create': 'member',
  'comment.edit': 'member',
  'comment.delete': 'member',
  'comment.set_resolved': 'member',
  'reaction.add': 'member',
  'reaction.remove': 'member',
  'label.create': 'member',
  'label.update': 'member',
  'label.delete': 'owner',
  'label.merge': 'owner',
  'assignment.mark_seen': 'own',
  'assignment.mark_all_seen': 'own',
  'saved_view.create': 'own',
  'saved_view.update': 'own',
  'saved_view.delete': 'own',
  'saved_view.set_sharing': 'own',
  'saved_view.set_display': 'own',
  'dashboard.create': 'own',
  'dashboard.rename': 'own',
  'dashboard.add_chart': 'own',
  'dashboard.remove_chart': 'own',
  'dashboard.set_sharing': 'own',
  'dashboard.delete': 'own',
  'notification.mark_read': 'own',
  'notification.mark_unread': 'own',
  'notification.mark_all_read': 'own',
  'issue.subscribe': 'own',
  'issue.unsubscribe': 'own',
  'notification.snooze': 'own',
  'notification.delete': 'own',
  'notification.delete_all': 'own',
  'notification.set_archived': 'own',
  'notification.archive_all': 'own',
  'issue.set_reminder': 'own',
  'notification_preference.set': 'own',
  'preference.set_group_collapsed': 'own',
  'favorite.add': 'own',
  'favorite.remove': 'own',
  'favorite.move': 'own',
  'document.create': 'member',
  'document.set_title': 'member',
  'document.set_content': 'member',
  'document.set_appearance': 'member',
  'document.react': 'member',
  'document.move': 'member',
  'document.delete': 'member',
  'document.restore': 'member',
  'document_comment.create': 'member',
  'document_comment.edit': 'member',
  'document_comment.delete': 'member',
  'document_comment.set_resolved': 'member',
  'document_comment.react': 'member',
  'user.set_name': 'own',
  'workspace.rename': 'owner',
  'workspace.leave': 'own',
  'workspace.delete': 'owner',
  'workspace.restore': 'owner',
  'workspace_member.set_role': 'owner',
  'workspace_member.remove': 'owner',
  'team.create': 'owner',
  'team.rename': 'owner',
  'team.set_access': 'owner',
  'team.set_parent': 'owner',
  'team.join': 'own',
  'team.leave': 'own',
  'team_member.add': 'owner',
  'team_member.remove': 'owner',
  'team.set_cycle_settings': 'owner',
  'team_status.create': 'owner',
  'team_status.update': 'owner',
  'team_status.delete': 'owner',
  'team_status.reorder': 'owner',
  'team.set_estimate_scale': 'owner',
  'team.set_triage': 'owner',
  'team.set_sla_rules': 'owner',
  'cycle.rename': 'owner',
  'team.set_cycle_options': 'owner',
  'cycle.set_description': 'owner',
  'cycle.set_dates': 'owner',
  'cycle.end': 'owner',
  'project.create': 'owner',
  'project.rename': 'owner',
  'project.set_access': 'owner',
  'project.archive': 'owner',
  'project.unarchive': 'owner',
  'project_member.add': 'owner',
  'project_member.remove': 'owner',
};
