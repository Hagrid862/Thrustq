/**
 * The trash (#697): what `GET /api/workspaces/{workspaceId}/trash` answers, and the words of its rows. A deleted issue
 * is not in the local copy, so this list needs the server. Plain TypeScript, no React.
 */
import type { TrashedIssue, TrashPage, TrashPurge } from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';

export type TrashResult = { ok: true; page: TrashPage } | { ok: false; offline: boolean };

/** One page of the trash, the last deleted first. Never throws. */
export async function fetchTrash(
  workspaceId: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<TrashResult> {
  try {
    const page = await api('get', '/api/workspaces/{workspaceId}/trash', {
      path: { workspaceId },
      query: cursor === null ? {} : { cursor },
      ...(signal ? { signal } : {}),
    });
    return { ok: true, page: page as TrashPage };
  } catch (error) {
    return { ok: false, offline: error instanceof ApiRequestError && error.code === 'network_error' };
  }
}

/** `more` is whether everything was asked for and some is left, for another request. */
export type PurgeResult = { ok: true; purged: string[]; more: boolean } | { ok: false };

/** Removes these deleted issues for good, or everything in the trash without `issueIds` (#776). Never throws. */
export async function purgeTrash(workspaceId: string, issueIds?: readonly string[]): Promise<PurgeResult> {
  try {
    const answer = (await api('post', '/api/workspaces/{workspaceId}/trash/purge', {
      path: { workspaceId },
      body: issueIds ? { issue_ids: [...issueIds] } : {},
    })) as TrashPurge;
    return { ok: true, ...answer };
  } catch {
    return { ok: false };
  }
}

/** "Deleted by Ana · removed in 12 days". */
export function trashNote(issue: Pick<TrashedIssue, 'deleted_by' | 'purge_at'>, now = Date.now()): string {
  const days = Math.max(0, Math.ceil((Date.parse(issue.purge_at) - now) / 86_400_000));
  const left = days <= 1 ? 'removed within a day' : `removed in ${days} days`;
  const who = issue.deleted_by?.name ?? null;
  return who ? `Deleted by ${who} · ${left}` : left.replace(/^r/, 'R');
}
