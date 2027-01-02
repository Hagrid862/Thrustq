import type {
  CreateGithubSync,
  GithubAccount,
  GithubApp,
  GithubAppState,
  GithubAuthorize,
  GithubCode,
  GithubInstallations,
  GithubManifest,
  GithubSync,
  UpdateGithubApp,
} from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { NEEDS_CONNECTION_TEXT } from '../sync/connection-guard';
import { inWorkspace } from '../workspace/acting';

/**
 * The GitHub App of a workspace and a person's GitHub account (docs/guides/github-app.md): what the "Integrations" and
 * "Profile" pages ask the API. Plain endpoints, online only. Plain TypeScript with no React.
 */

export type Attempt<T> = { ok: true; value: T } | { ok: false; trouble: string; gone: boolean };

/** `what` completes "Couldn’t …". A refusal (409) says why in the API's own words. */
async function attempt<T>(what: string, run: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    const code = error instanceof ApiRequestError ? error.code : undefined;
    let trouble = `Couldn’t ${what}. Try again.`;
    if (code === 'network_error') trouble = NEEDS_CONNECTION_TEXT;
    else if (code === 'conflict' && error instanceof ApiRequestError) trouble = `${error.message}.`;
    return { ok: false, trouble, gone: code === 'not_found' };
  }
}

export const readGithubApp = (signal?: AbortSignal): Promise<Attempt<GithubAppState>> =>
  attempt('load the GitHub App', async () =>
    api('get', '/api/integrations/github-app', { ...(signal ? { signal } : {}), ...(await inWorkspace()) }),
  );

export const githubManifest = (organization?: string): Promise<Attempt<GithubManifest>> =>
  attempt('start the registration', async () =>
    api('post', '/api/integrations/github-app/manifest', {
      body: organization ? { organization } : {},
      ...(await inWorkspace()),
    }),
  );

export const convertGithubApp = (body: GithubCode): Promise<Attempt<GithubApp>> =>
  attempt('register the app', async () =>
    api('post', '/api/integrations/github-app/conversion', { body, ...(await inWorkspace()) }),
  );

export const updateGithubApp = (body: UpdateGithubApp): Promise<Attempt<GithubApp>> =>
  attempt('change this', async () => api('patch', '/api/integrations/github-app', { body, ...(await inWorkspace()) }));

export const takeOverGithubApp = (): Promise<Attempt<GithubApp>> =>
  attempt('take the app over', async () => api('post', '/api/integrations/github-app/take-over', await inWorkspace()));

export const removeGithubApp = (): Promise<Attempt<GithubAppState>> =>
  attempt('remove the app', async () => api('delete', '/api/integrations/github-app', await inWorkspace()));

export const readInstallations = (signal?: AbortSignal): Promise<Attempt<GithubInstallations>> =>
  attempt('ask GitHub for the repositories', async () =>
    api('get', '/api/integrations/github-app/installations', {
      ...(signal ? { signal } : {}),
      ...(await inWorkspace()),
    }),
  );

export const createGithubSync = (body: CreateGithubSync): Promise<Attempt<GithubSync>> =>
  attempt('start syncing', async () =>
    api('post', '/api/integrations/github-app/syncs', { body, ...(await inWorkspace()) }),
  );

export const resumeGithubSync = (syncId: string): Promise<Attempt<GithubSync>> =>
  attempt('resume the sync', async () =>
    api('post', '/api/integrations/github-app/syncs/{syncId}/resume', { path: { syncId }, ...(await inWorkspace()) }),
  );

export const removeGithubSync = (syncId: string): Promise<Attempt<GithubAppState>> =>
  attempt('stop syncing', async () =>
    api('delete', '/api/integrations/github-app/syncs/{syncId}', { path: { syncId }, ...(await inWorkspace()) }),
  );

export const readGithubAccount = (signal?: AbortSignal): Promise<Attempt<GithubAccount>> =>
  attempt('load your GitHub account', async () =>
    api('get', '/api/me/github-account', { ...(signal ? { signal } : {}), ...(await inWorkspace()) }),
  );

export const authorizeGithubAccount = (): Promise<Attempt<GithubAuthorize>> =>
  attempt('start the sign-in', async () => api('post', '/api/me/github-account/authorize', await inWorkspace()));

export const connectGithubAccount = (body: GithubCode): Promise<Attempt<GithubAccount>> =>
  attempt('connect your GitHub account', async () =>
    api('post', '/api/me/github-account', { body, ...(await inWorkspace()) }),
  );

export const disconnectGithubAccount = (): Promise<Attempt<GithubAccount>> =>
  attempt('disconnect your GitHub account', async () => api('delete', '/api/me/github-account', await inWorkspace()));

/** What GitHub put in the address when it sent the person back, or `null`. */
export type GithubReturn = { code: GithubCode | null; installed: boolean };

export function readGithubReturn(search: string): GithubReturn | null {
  const params = new URLSearchParams(search);
  const code = params.get('code');
  const state = params.get('state');
  const installed = params.has('installation_id') || params.has('setup_action');
  if (code && state) return { code: { code, state }, installed };
  return installed ? { code: null, installed } : null;
}

/**
 * Reads what GitHub sent back, once, and takes it out of the address: a code works once, and a reload or "Back to app"
 * must not send it again.
 */
export function takeGithubReturn(): GithubReturn | null {
  const found = readGithubReturn(window.location.search);
  if (found) window.history.replaceState(null, '', window.location.pathname);
  return found;
}

/** Leaves the app for a page of GitHub. */
export function leaveTo(url: string): void {
  window.location.assign(url);
}
