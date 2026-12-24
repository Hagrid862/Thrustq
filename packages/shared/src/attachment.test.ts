import { describe, expect, it } from 'vitest';
import { attachmentIdsIn, attachmentMarkdown, isAttachmentPath } from './attachment.js';

const id = '0193f500-0000-7000-8000-000000000001';
const other = '0193F500-0000-7000-8000-000000000002';

describe('attachment links', () => {
  it('takes only the exact address of an attachment as one', () => {
    expect(isAttachmentPath(`/api/attachments/${id}`)).toBe(true);
    for (const url of [
      `https://example.test/api/attachments/${id}`,
      `//example.test/api/attachments/${id}`,
      `/api/attachments/${id}/`,
      `/api/attachments/${id}?a=1`,
      `/api/attachments/../auth/sign-out`,
      '/api/attachments/abc',
    ]) {
      expect(isAttachmentPath(url), url).toBe(false);
    }
  });

  it('finds the attachments a text links to, each once', () => {
    const text = `![a](/api/attachments/${id}) [b](/api/attachments/${other}) and /api/attachments/${id} again`;
    expect(attachmentIdsIn(text)).toEqual([id, other.toLowerCase()]);
    expect(attachmentIdsIn('nothing here')).toEqual([]);
  });

  it('writes an image in place and any other file as a link, with a name that can’t break out', () => {
    expect(attachmentMarkdown({ id, name: 'shot.png', contentType: 'image/png', size: 1 })).toBe(
      `![shot.png](/api/attachments/${id})`,
    );
    expect(
      attachmentMarkdown({
        id,
        name: 'a](https://evil.test) [b.pdf',
        contentType: 'application/octet-stream',
        size: 1,
      }),
    ).toBe(`[a\\](https://evil.test) \\[b.pdf](/api/attachments/${id})`);
  });
});
