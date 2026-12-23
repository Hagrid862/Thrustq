import { RESERVED_WORKSPACE_SLUGS, WORKSPACE_SLUG_PATTERN } from '@thrustq/shared';
import type { ShellConfig } from './worker';

/**
 * The first segments of the pages that are not a workspace, so never kept by the shell worker. The reserved slugs of
 * `@thrustq/shared` and `invite`, which has a page (`app/invite`) but is not reserved, and `error_tunnel`, the route errors are sent through. `config.test.ts` checks that
 * every folder of `app/` is here, so a new top-level page can't be kept by mistake.
 */
export const NOT_WORKSPACES: readonly string[] = [...RESERVED_WORKSPACE_SLUGS, 'invite', 'error_tunnel'];

/** The worker's settings for a build. */
export const shellConfig = (buildId: string): ShellConfig => ({
  buildId,
  slugPattern: WORKSPACE_SLUG_PATTERN.source,
  notWorkspaces: NOT_WORKSPACES,
});
