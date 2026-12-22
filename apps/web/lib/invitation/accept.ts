import type { InvitationDetails } from '@thrustq/shared';
import { createApiClient } from '../api/client';
import { ApiRequestError } from '../api/error';
import { askAndForgetOthers } from '../auth/forget-others';
import { routes } from '../routes';
import { clearIdentityHints } from '../sync/identity-hint';

/**
 * Its own client: `/invite` is public, so a 401 is an answer here (the person is signed out), not a reason to leave
 * for sign-in with the page as `returnTo` before the invitation was even shown. Who was here is still forgotten, as
 * after every 401: no local copy opens without a session.
 */
const quietApi = createApiClient({ onUnauthorized: () => clearIdentityHints() });

type Send = typeof quietApi;

/** Who is looking at the invitation: nobody signed in, or someone, with the workspace they are in (D13). */
export type Visitor =
  | { signedIn: false }
  | { signedIn: true; email: string; workspace: { name: string; slug: string } | null };

/** Why a request got no usable answer, as the screen words it. */
export type Trouble =
  /** No invitation for this token, or not a token at all (404, 400). */
  | { kind: 'unknown-link' }
  | { kind: 'rate-limited'; retryAfterSeconds: number | undefined }
  | { kind: 'offline' }
  | { kind: 'failed' };

function troubleOf(error: unknown): Trouble {
  if (!(error instanceof ApiRequestError)) return { kind: 'failed' };
  switch (error.code) {
    case 'not_found':
    case 'validation_failed':
      return { kind: 'unknown-link' };
    case 'rate_limited':
      return { kind: 'rate-limited', retryAfterSeconds: error.retryAfterSeconds };
    case 'network_error':
      return { kind: 'offline' };
    default:
      return { kind: 'failed' };
  }
}

/** What a lookup says: the same states as the API's, with the details where there are any. */
export type LookupOutcome =
  | { kind: 'pending' | 'wrong-account' | 'blocked'; invitation: InvitationDetails }
  | { kind: 'expired' | 'revoked' | 'used' }
  | Trouble;

/** `POST /api/invitations/lookup`. Public; with a session it also says `wrong_account` and `blocked`. Never throws. */
export async function lookupInvitation(token: string, send: Send = quietApi): Promise<LookupOutcome> {
  try {
    const result = await send('post', '/api/invitations/lookup', { body: { token } });
    switch (result.status) {
      case 'pending':
        return { kind: 'pending', invitation: result.invitation };
      case 'wrong_account':
        return { kind: 'wrong-account', invitation: result.invitation };
      case 'blocked':
        return { kind: 'blocked', invitation: result.invitation };
      default:
        return { kind: result.status };
    }
  } catch (error) {
    return troubleOf(error);
  }
}

/** What accepting says. `accepted` carries where to go; `signed-out` means the session ended meanwhile. */
export type AcceptOutcome =
  | { kind: 'accepted'; workspaceSlug: string; teamId: string | null }
  | { kind: 'wrong-account' | 'blocked' }
  | { kind: 'expired' | 'revoked' | 'used' }
  | { kind: 'signed-out' }
  | Trouble;

/** `POST /api/invitations/accept`: needs a session. Each state is its own answer; only `accepted` changes anything. */
export async function acceptInvitation(token: string, send: Send = quietApi): Promise<AcceptOutcome> {
  try {
    const result = await send('post', '/api/invitations/accept', { body: { token } });
    switch (result.status) {
      case 'accepted':
        return { kind: 'accepted', workspaceSlug: result.workspace.slug, teamId: result.teamId };
      default:
        return { kind: result.status === 'wrong_account' ? 'wrong-account' : result.status };
    }
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 401) return { kind: 'signed-out' };
    return troubleOf(error);
  }
}

/**
 * `GET /api/auth/me`: who is signed in, or `{ signedIn: false }` for a 401. Offline or a server error is `undefined`:
 * the page can still show the invitation, and acting on it finds out. Never throws.
 */
export async function whoIsLooking(send: Send = quietApi): Promise<Visitor | undefined> {
  try {
    const me = await askAndForgetOthers(() => send('get', '/api/auth/me'));
    return {
      signedIn: true,
      email: me.user.email,
      workspace: me.workspace && { name: me.workspace.name, slug: me.workspace.slug },
    };
  } catch (error) {
    return error instanceof ApiRequestError && error.status === 401 ? { signedIn: false } : undefined;
  }
}

/**
 * Where the person lands after accepting (F3 step 4). The invited project when there is one; a team's page for a team
 * invitation (the answer names the team's Triage project by ID only, and addresses use the prefix); My issues for the
 * workspace alone.
 */
export function landingPath(invitation: InvitationDetails, accepted: { workspaceSlug: string; teamId: string | null }) {
  if (invitation.project) return routes.project(accepted.workspaceSlug, invitation.project.prefix);
  if (accepted.teamId) return routes.team(accepted.workspaceSlug, accepted.teamId);
  return routes.myIssues(accepted.workspaceSlug);
}
