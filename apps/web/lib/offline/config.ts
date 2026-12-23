import { RESERVED_WORKSPACE_SLUGS, WORKSPACE_SLUG_PATTERN } from '@thrustq/shared';
import type { ShellConfig } from './worker';

/** The worker's settings for a build. */
export const shellConfig = (buildId: string, boardChunks: readonly string[] = []): ShellConfig => ({
  buildId,
  boardChunks,
  slugPattern: WORKSPACE_SLUG_PATTERN.source,
  // The first segments of the pages that are not a workspace, so never kept by the shell worker.
  notWorkspaces: RESERVED_WORKSPACE_SLUGS,
});
