import type { SaveSentryIntegration, SentryIntegrationState } from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { inWorkspace } from '../workspace/acting';

/** The owner's side of the Sentry integration (#707). Plain endpoints, online only. Plain TypeScript with no React. */

export type SentryAttempt =
  | { ok: true; value: SentryIntegrationState }
  | { ok: false; offline: boolean; gone: boolean };

async function attempt(run: () => Promise<SentryIntegrationState>): Promise<SentryAttempt> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    const code = error instanceof ApiRequestError ? error.code : undefined;
    return { ok: false, offline: code === 'network_error', gone: code === 'not_found' };
  }
}

export function readSentry(signal?: AbortSignal): Promise<SentryAttempt> {
  return attempt(async () => {
    const options = { ...(signal ? { signal } : {}), ...(await inWorkspace()) };
    return api('get', '/api/integrations/sentry', options);
  });
}

export function saveSentry(body: SaveSentryIntegration): Promise<SentryAttempt> {
  return attempt(async () => api('put', '/api/integrations/sentry', { body, ...(await inWorkspace()) }));
}

export function disconnectSentry(): Promise<SentryAttempt> {
  return attempt(async () => api('delete', '/api/integrations/sentry', await inWorkspace()));
}
