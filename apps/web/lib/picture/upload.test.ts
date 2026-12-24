import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/error';
import { removePicture, uploadPicture } from './upload';

const api = vi.hoisted(() => vi.fn());
vi.mock('../api/client', () => ({ api }));
vi.mock('../report-error', () => ({ safeReportError: vi.fn() }));

const chosen = new Blob(['chosen'], { type: 'image/jpeg' });
const prepared = new Blob(['prepared'], { type: 'image/webp' });
const prepare = () => Promise.resolve(prepared);
const WORKSPACE = '0193f500-0000-7000-8000-000000000001';

describe('uploading a picture (#700)', () => {
  it('sends what was made of the file, never the file as chosen', async () => {
    api.mockResolvedValue({ pictureId: WORKSPACE });
    expect(await uploadPicture({ kind: 'avatar' }, chosen, prepare)).toEqual({ kind: 'done' });
    expect(api).toHaveBeenLastCalledWith('put', '/api/me/avatar', { file: prepared });
    await uploadPicture({ kind: 'logo', workspaceId: WORKSPACE }, chosen, prepare);
    expect(api).toHaveBeenLastCalledWith('put', '/api/workspaces/{workspaceId}/logo', {
      path: { workspaceId: WORKSPACE },
      file: prepared,
    });
  });

  it('sends nothing for a file the browser can’t read as a picture', async () => {
    api.mockClear();
    const outcome = await uploadPicture({ kind: 'avatar' }, chosen, () => Promise.reject(new Error('no')));
    expect(outcome).toEqual({ kind: 'failed', message: expect.stringContaining('PNG, JPEG or WebP') });
    expect(api).not.toHaveBeenCalled();
  });

  it.each([
    ['validation_failed', 400, 'PNG, JPEG or WebP'],
    ['forbidden', 403, 'Only owners and admins'],
    ['network_error', 0, 'Couldn’t upload'],
  ] as const)('words a %s answer', async (code, status, words) => {
    api.mockRejectedValue(new ApiRequestError('no', { code, status }));
    expect(await uploadPicture({ kind: 'avatar' }, chosen, prepare)).toEqual({
      kind: 'failed',
      message: expect.stringContaining(words),
    });
  });

  it('removes, and says so when it can’t', async () => {
    api.mockResolvedValue({ pictureId: null });
    expect(await removePicture({ kind: 'avatar' })).toEqual({ kind: 'done' });
    expect(api).toHaveBeenLastCalledWith('delete', '/api/me/avatar');
    api.mockRejectedValue(new ApiRequestError('no', { code: 'network_error', status: 0 }));
    expect(await removePicture({ kind: 'logo', workspaceId: WORKSPACE })).toEqual({
      kind: 'failed',
      message: 'Couldn’t remove the picture. Try again.',
    });
  });
});
