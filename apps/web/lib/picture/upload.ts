import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { safeReportError } from '../report-error';
import { preparePicture } from './prepare';

/** Whose picture: the person's own, or a workspace's logo. */
export type PictureTarget = { kind: 'avatar' } | { kind: 'logo'; workspaceId: string };

export type PictureOutcome = { kind: 'done' } | { kind: 'failed'; message: string };

const UNREADABLE = 'That file isn’t a picture we can use. Choose a PNG, JPEG or WebP.';

function failure(error: unknown, action: 'upload' | 'remove'): PictureOutcome {
  if (error instanceof ApiRequestError) {
    if (error.code === 'validation_failed') return { kind: 'failed', message: UNREADABLE };
    if (error.code === 'forbidden') return { kind: 'failed', message: 'Only owners and admins can change the logo.' };
    if (error.code !== 'network_error' && error.code !== 'rate_limited') safeReportError(error);
  } else {
    safeReportError(error);
  }
  return { kind: 'failed', message: `Couldn’t ${action} the picture. Try again.` };
}

/** Makes the chosen file ready and sends it. Never throws. */
export async function uploadPicture(
  target: PictureTarget,
  file: Blob,
  prepare: typeof preparePicture = preparePicture,
): Promise<PictureOutcome> {
  let picture: Blob;
  try {
    picture = await prepare(file);
  } catch {
    return { kind: 'failed', message: UNREADABLE };
  }
  try {
    if (target.kind === 'avatar') await api('put', '/api/me/avatar', { file: picture });
    else {
      await api('put', '/api/workspaces/{workspaceId}/logo', {
        path: { workspaceId: target.workspaceId },
        file: picture,
      });
    }
    return { kind: 'done' };
  } catch (error) {
    return failure(error, 'upload');
  }
}

export async function removePicture(target: PictureTarget): Promise<PictureOutcome> {
  try {
    if (target.kind === 'avatar') await api('delete', '/api/me/avatar');
    else await api('delete', '/api/workspaces/{workspaceId}/logo', { path: { workspaceId: target.workspaceId } });
    return { kind: 'done' };
  } catch (error) {
    return failure(error, 'remove');
  }
}
