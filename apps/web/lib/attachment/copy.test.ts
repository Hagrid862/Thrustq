// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyAttachments } from './copy';

const send = vi.hoisted(() => vi.fn());
vi.mock('./upload', () => ({ sendAttachment: send }));

const OLD = '0193f500-0000-7000-8000-000000000001';
const GONE = '0193f500-0000-7000-8000-000000000002';
const NEW = '0193f500-0000-7000-8000-000000000003';

describe('copyAttachments', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uploads each file again and links the copy to it, keeping the link of one it can’t read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith(GONE)
          ? new Response('', { status: 404 })
          : new Response('bytes', {
              headers: { 'content-disposition': `inline; filename="a_b.png"; filename*=UTF-8''a%20b.png` },
            }),
      ),
    );
    send.mockResolvedValue({ id: NEW });
    const plain = { description: 'No files here' };
    const withFiles = {
      description: `![a](/api/attachments/${OLD}) [again](/api/attachments/${OLD}) [b](/api/attachments/${GONE})`,
    };

    const { copies, complete } = await copyAttachments([withFiles, plain], 'w');

    expect(complete).toBe(false);
    expect(copies[0]?.description).toBe(
      `![a](/api/attachments/${NEW}) [again](/api/attachments/${NEW}) [b](/api/attachments/${GONE})`,
    );
    expect(copies[1]).toBe(plain);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toEqual({ workspaceId: 'w' });
    expect(send.mock.calls[0]?.[1]).toHaveProperty('name', 'a b.png');
  });
});
