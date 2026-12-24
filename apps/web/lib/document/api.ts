/** What of documents (#710) is read from the server: their history and the trash. Neither is in the local copy. */
import type { DocumentTrash, DocumentVersionContent, DocumentVersions } from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';

export type Loaded<T> = { ok: true; data: T } | { ok: false; offline: boolean };

async function load<T>(request: () => Promise<unknown>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: (await request()) as T };
  } catch (error) {
    return { ok: false, offline: error instanceof ApiRequestError && error.code === 'network_error' };
  }
}

export const fetchVersions = (documentId: string) =>
  load<DocumentVersions>(() => api('get', '/api/documents/{documentId}/versions', { path: { documentId } }));

export const fetchVersion = (documentId: string, versionId: string) =>
  load<DocumentVersionContent>(() =>
    api('get', '/api/documents/{documentId}/versions/{versionId}', { path: { documentId, versionId } }),
  );

export const fetchDocumentTrash = (workspaceId: string) =>
  load<DocumentTrash>(() => api('get', '/api/workspaces/{workspaceId}/documents/trash', { path: { workspaceId } }));
