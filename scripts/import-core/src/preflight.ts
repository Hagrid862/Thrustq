import { ApiError, type Me, type Project, type Team, type ThrustqClient } from './client.ts';
import { PreflightError, resolveTargets } from './run.ts';
import type { Mapping } from './text.ts';

// What can be checked on the Thrustq side before the source is read, which can take a long time: a bad token or mapping
// is told at once. Only reads.

export interface PreflightOptions {
  /** Default: the workspace the token's person is in. */
  readonly workspaceId: string | null;
  /** An `import` writes, so its token must too. A `verify` does not use the mapping's projects. */
  readonly mode: 'import' | 'dry-run' | 'verify';
}

const apiStatus = (error: unknown): number => (error instanceof ApiError ? error.status : 0);

export async function preflight(client: ThrustqClient, mapping: Mapping, options: PreflightOptions): Promise<void> {
  let me: Me;
  try {
    me = await client.get<Me>('/api/auth/me');
  } catch (error) {
    if (apiStatus(error) !== 401) throw error;
    throw new PreflightError(['Thrustq does not accept THRUSTQ_TOKEN (401): it is wrong, revoked or expired']);
  }
  if (options.mode === 'import') {
    try {
      const token = await client.get<{ scope?: unknown }>('/api/tokens/self');
      if (token.scope === 'read') {
        throw new PreflightError(['THRUSTQ_TOKEN can only read: an import needs a Read and write token']);
      }
    } catch (error) {
      // A Thrustq that cannot tell the scope: the first write says it (403).
      if (apiStatus(error) !== 404) throw error;
    }
  }
  const workspaceId = (options.workspaceId ?? me.workspace?.id)?.toLowerCase();
  if (workspaceId === undefined) {
    throw new PreflightError(['The token’s person is in no workspace: pass --workspace <id>']);
  }
  const ws = `/api/workspaces/${encodeURIComponent(workspaceId)}`;
  let targets: [{ teams: Team[] }, { projects: Project[] }];
  try {
    targets = await Promise.all([
      client.get<{ teams: Team[] }>(`${ws}/teams`),
      client.get<{ projects: Project[] }>(`${ws}/projects`),
    ]);
  } catch (error) {
    if (apiStatus(error) !== 404 && apiStatus(error) !== 400) throw error;
    throw new PreflightError([
      `no workspace ${workspaceId} that the token reaches: a token is for the workspace it was made in (check --workspace)`,
    ]);
  }
  if (options.mode !== 'verify') resolveTargets(mapping, targets[0].teams, targets[1].projects);
}
