import type {
  GitAutomation,
  GithubIntegration,
  GithubIntegrationState,
  GithubIntegrationWithSecret,
  GitSettings,
} from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { NEEDS_CONNECTION_TEXT } from '../sync/connection-guard';

/**
 * The owner's side of the GitHub integration (#693): what the "GitHub" page and the pull request automations of team
 * settings ask the API. Plain endpoints, online only. Plain TypeScript with no React.
 */

export type GithubAttempt<T> =
  | { ok: true; value: T }
  | { ok: false; offline: boolean; conflict: boolean; gone: boolean };

async function attempt<T>(run: () => Promise<T>): Promise<GithubAttempt<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    const code = error instanceof ApiRequestError ? error.code : undefined;
    return { ok: false, offline: code === 'network_error', conflict: code === 'conflict', gone: code === 'not_found' };
  }
}

/** A sentence for a request that did not work. `what` completes "Couldn’t …". */
export const githubTrouble = (answer: { offline: boolean }, what: string): string =>
  answer.offline ? NEEDS_CONNECTION_TEXT : `Couldn’t ${what}. Try again.`;

export function readGithub(signal?: AbortSignal): Promise<GithubAttempt<GithubIntegrationState>> {
  return attempt(() => api('get', '/api/integrations/github', signal ? { signal } : {}));
}

/** The secret is in the answer, once. */
export function connectGithub(): Promise<GithubAttempt<GithubIntegrationWithSecret>> {
  return attempt(() => api('post', '/api/integrations/github'));
}

export function setLinkCommits(linkCommits: boolean): Promise<GithubAttempt<GithubIntegration>> {
  return attempt(() => api('patch', '/api/integrations/github', { body: { linkCommits } }));
}

export function rotateGithubSecret(): Promise<GithubAttempt<GithubIntegrationWithSecret>> {
  return attempt(() => api('post', '/api/integrations/github/rotate-secret'));
}

export function disconnectGithub(): Promise<GithubAttempt<GithubIntegrationState>> {
  return attempt(() => api('delete', '/api/integrations/github'));
}

export function saveBranchFormat(branchFormat: string): Promise<GithubAttempt<GitSettings>> {
  return attempt(() => api('put', '/api/git/settings', { body: { branchFormat } }));
}

export function readGitAutomation(teamId: string, signal?: AbortSignal): Promise<GithubAttempt<GitAutomation>> {
  return attempt(() =>
    api('get', '/api/teams/{teamId}/git-automation', { path: { teamId }, ...(signal ? { signal } : {}) }),
  );
}

export function saveGitAutomation(teamId: string, rules: GitAutomation): Promise<GithubAttempt<GitAutomation>> {
  return attempt(() => api('put', '/api/teams/{teamId}/git-automation', { path: { teamId }, body: rules }));
}
