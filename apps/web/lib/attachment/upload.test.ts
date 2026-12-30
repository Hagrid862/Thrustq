import { ATTACHMENT_MAX_BYTES } from '@thrustq/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { uploadAttachment } from './upload';

vi.mock('../api/client', () => ({ api: vi.fn() }));
vi.mock('../report-error', () => ({ safeReportError: vi.fn() }));

const ID = '0192f000-0000-7000-8000-000000000001';
const sent = vi.mocked(api);
const png = () => new File(['png'], 'Screen shot ü.png');

describe('uploadAttachment', () => {
  // In braces: what a hook returns is run as its cleanup, and the reset mock is a function.
  beforeEach(() => {
    sent.mockReset();
  });

  it('sends the bytes with the name in a header, and gives the Markdown of what the server saw', async () => {
    sent.mockResolvedValue({ id: ID, name: 'Screen shot ü.png', contentType: 'image/png', size: 3 } as never);
    const file = png();
    expect(await uploadAttachment({ issueId: 'i1' }, file)).toEqual({
      kind: 'done',
      markdown: `![Screen shot ü.png](/api/attachments/${ID})`,
    });
    expect(sent).toHaveBeenCalledWith('post', '/api/issues/{issueId}/attachments', {
      file,
      headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'Screen%20shot%20%C3%BC.png' },
      path: { issueId: 'i1' },
    });
  });

  it('sends a file of an issue that is not made yet to the workspace', async () => {
    sent.mockResolvedValue({ id: ID, name: 'a.zip', contentType: 'application/octet-stream', size: 3 } as never);
    expect(await uploadAttachment({ workspaceId: 'w1' }, png())).toEqual({
      kind: 'done',
      markdown: `[a.zip](/api/attachments/${ID})`,
    });
    expect(sent.mock.calls[0]?.[1]).toBe('/api/workspaces/{workspaceId}/attachments');
  });

  it('refuses an empty or oversized file without sending it', async () => {
    const big = png();
    Object.defineProperty(big, 'size', { value: ATTACHMENT_MAX_BYTES + 1 });
    expect(await uploadAttachment({ issueId: 'i1' }, new File([], 'e.txt'))).toEqual({
      kind: 'failed',
      message: 'Couldn’t attach “e.txt”. The file is empty.',
    });
    expect(await uploadAttachment({ issueId: 'i1' }, big)).toMatchObject({
      message: expect.stringContaining('10 MB at most'),
    });
    expect(sent).not.toHaveBeenCalled();
  });

  it.each([
    [new ApiRequestError('x', { code: 'validation_failed', status: 400 }), 'The server refused it.'],
    [new ApiRequestError('x', { code: 'rate_limited', status: 429 }), 'Too many files at once. Try again in a moment.'],
    [new Error('boom'), 'Try again.'],
  ])('says why it failed', async (error, why) => {
    sent.mockRejectedValue(error);
    expect(await uploadAttachment({ issueId: 'i1' }, png())).toEqual({
      kind: 'failed',
      message: `Couldn’t attach “Screen shot ü.png”. ${why}`,
    });
  });
});
