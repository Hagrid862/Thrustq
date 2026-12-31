import type {
  CreateDataImport,
  DataImport,
  DataImportList,
  ImportErrorCode,
  ImportSourceKind,
  StartDataImport,
} from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { NEEDS_CONNECTION_TEXT } from '../sync/connection-guard';
import { inWorkspace } from '../workspace/acting';

/**
 * The owner's side of the import from GitHub and Linear: what the "Import" page asks the API, and the words it uses.
 * Plain endpoints, online only. A token is sent once and never comes back. Plain TypeScript with no React.
 */

export type ImportAttempt<T> = { ok: true; value: T } | { ok: false; message: string; gone: boolean };

async function attempt<T>(what: string, run: () => Promise<T>): Promise<ImportAttempt<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    const code = error instanceof ApiRequestError ? error.code : undefined;
    // What the API refused is said in its own words; the rest in ours.
    const said = (code === 'bad_request' || code === 'conflict') && error instanceof Error ? error.message : null;
    const message =
      code === 'network_error' ? NEEDS_CONNECTION_TEXT : (said ?? `Couldn’t ${what}. Try again in a moment.`);
    return { ok: false, message, gone: code === 'not_found' };
  }
}

export function listImports(signal?: AbortSignal): Promise<ImportAttempt<DataImportList>> {
  return attempt('load the imports', async () =>
    api('get', '/api/imports', { ...(signal ? { signal } : {}), ...(await inWorkspace()) }),
  );
}

export function readImport(importId: string, signal?: AbortSignal): Promise<ImportAttempt<DataImport>> {
  return attempt('load the import', async () =>
    api('get', '/api/imports/{importId}', {
      path: { importId },
      ...(signal ? { signal } : {}),
      ...(await inWorkspace()),
    }),
  );
}

export function createImport(body: CreateDataImport): Promise<ImportAttempt<DataImport>> {
  return attempt('connect', async () => api('post', '/api/imports', { body, ...(await inWorkspace()) }));
}

export function scanImport(importId: string, containerId: string): Promise<ImportAttempt<DataImport>> {
  return attempt('read it', async () =>
    api('post', '/api/imports/{importId}/scan', {
      path: { importId },
      body: { containerId },
      ...(await inWorkspace()),
    }),
  );
}

export function startImport(importId: string, body: StartDataImport): Promise<ImportAttempt<DataImport>> {
  return attempt('start the import', async () =>
    api('post', '/api/imports/{importId}/start', { path: { importId }, body, ...(await inWorkspace()) }),
  );
}

export function cancelImport(importId: string): Promise<ImportAttempt<DataImport>> {
  return attempt('cancel the import', async () =>
    api('post', '/api/imports/{importId}/cancel', { path: { importId }, ...(await inWorkspace()) }),
  );
}

export const SOURCES: Record<
  ImportSourceKind,
  { name: string; container: string; tokenLabel: string; tokenHint: string }
> = {
  github: {
    name: 'GitHub',
    container: 'Repository',
    tokenLabel: 'Personal access token',
    tokenHint: 'A fine-grained token with read access to Issues, or a classic one with the repo scope.',
  },
  linear: {
    name: 'Linear',
    container: 'Team',
    tokenLabel: 'Personal API key',
    tokenHint: 'Made in Linear under Settings, Security & access. Read access is enough.',
  },
};

export function errorText(error: ImportErrorCode, source: ImportSourceKind): string {
  const { name } = SOURCES[source];
  const texts: Record<ImportErrorCode, string> = {
    token_rejected: `${name} did not accept the token.`,
    no_access: 'The token does not have access to this.',
    not_found: `${name} no longer shows this to the token.`,
    rate_limited: `${name} limited the requests for too long.`,
    source_unavailable: `${name} could not be reached.`,
    too_large: 'There is more here than one import takes.',
    not_allowed: 'Who started it is no longer an owner of the workspace.',
    project_unavailable: 'The project is gone or archived.',
    expired: 'The token waited too long and was removed.',
    internal: 'Something went wrong on our side.',
  };
  return texts[error];
}

export const isRunning = (status: DataImport['status']): boolean => status === 'scanning' || status === 'importing';
export const isOver = (status: DataImport['status']): boolean =>
  status === 'done' || status === 'failed' || status === 'canceled';

export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
