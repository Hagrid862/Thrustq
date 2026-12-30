import { ATTACHMENT_NAME_MAX_LENGTH, type AttachmentContentType } from '@thrustq/shared';
import { sniffPicture } from '../picture/read-picture.js';

/** The most pixels a side, and in all, an image shown in the page may declare. A larger one is only downloaded. */
export const INLINE_MAX_SIDE = 16_384;
export const INLINE_MAX_PIXELS = 64_000_000;

function gifSize(data: Buffer) {
  const start = data.toString('latin1', 0, 6);
  if (data.length < 10 || (start !== 'GIF87a' && start !== 'GIF89a')) return null;
  return { contentType: 'image/gif' as const, width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
}

/**
 * What a file is served as. Only its first bytes say so, never its name or what the upload called it: one of the four
 * image types, shown in the page, or `application/octet-stream`, which is only ever downloaded. So HTML, SVG and
 * scripts are never served as themselves.
 */
export function contentTypeOf(data: Buffer): AttachmentContentType {
  const image = gifSize(data) ?? sniffPicture(data);
  if (!image || image.width < 1 || image.height < 1) return 'application/octet-stream';
  const { width, height, contentType } = image;
  if (width > INLINE_MAX_SIDE || height > INLINE_MAX_SIDE || width * height > INLINE_MAX_PIXELS) {
    return 'application/octet-stream';
  }
  return contentType;
}

/**
 * Control characters, the marks that reorder text (a name could show `gpj.exe` as `exe.jpg`), halves of a surrogate
 * pair, and path separators.
 */
const UNWANTED = /[\p{Cc}\p{Cs}\u200e\u200f\u202a-\u202e\u2066-\u2069/\\]+/gu;

/** The name a file is kept under, from the percent-encoded header of the upload. Never empty. */
export function fileName(header: string | undefined): string {
  let decoded = '';
  try {
    decoded = decodeURIComponent(header ?? '');
  } catch {
    // Not percent-encoded as said: the file gets the default name.
  }
  const clean = decoded.replace(UNWANTED, ' ').replace(/\s+/g, ' ').trim();
  // By code points, as the database counts them.
  const cut = [...clean].slice(-ATTACHMENT_NAME_MAX_LENGTH).join('').trim();
  return cut === '' || cut === '.' || cut === '..' ? 'file' : cut;
}

/**
 * `Content-Disposition` of a file: an image is shown, anything else is downloaded. The name goes in both forms of RFC
 * 6266, the plain one with every character that could end it or the header replaced.
 */
export function contentDisposition(name: string, inline: boolean): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\%;]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
  return `${inline ? 'inline' : 'attachment'}; filename="${plain}"; filename*=UTF-8''${encoded}`;
}
