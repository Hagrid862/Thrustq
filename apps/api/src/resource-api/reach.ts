import { NotFoundException } from '@nestjs/common';
import type { RequestUser } from '../actor/actor-resolver.js';

// The one place a route that names a row, not a workspace, is held to the workspace an API token is bound to (#716,
// `scopedWorkspace`). Until a credential carries a workspace, a token reaches what its person reaches.

/** The workspace the token is bound to: `undefined` for a browser session, and for a credential without one. */
export function boundWorkspace(user: RequestUser): string | null | undefined {
  return (user.credential as { readonly workspaceId?: string | null } | undefined)?.workspaceId;
}

/** 404, as for a row that does not exist, when the token may not reach `workspaceId`. */
export function assertReaches(user: RequestUser, workspaceId: string): void {
  const bound = boundWorkspace(user);
  // A path may write the id in capitals.
  if (bound !== undefined && bound !== workspaceId.toLowerCase()) throw new NotFoundException();
}

/** No workspace has it: where a token that reaches none looks, and finds nothing. */
const NO_WORKSPACE = '00000000-0000-0000-0000-000000000000';

/** The workspace to look an issue up in: the one named, or the token's. 404 when they differ. */
export function reachable(user: RequestUser, requested?: string): string | undefined {
  const bound = boundWorkspace(user);
  if (bound === undefined) return requested;
  if (requested !== undefined) assertReaches(user, requested);
  return bound ?? NO_WORKSPACE;
}
