import { PICTURE_MAX_BYTES, PICTURE_MAX_SIDE, type PictureType } from '@thrustq/shared';
import { ValidationException } from '../common/errors.js';

export interface Size {
  width: number;
  height: number;
}

export interface UploadedFile {
  contentType: PictureType;
  data: Buffer;
}

const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The width and height in a PNG's `IHDR`, which is its first chunk. */
function pngSize(data: Buffer): Size | null {
  if (data.length < 24 || !data.subarray(0, 8).equals(PNG_START)) return null;
  if (data.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

/**
 * The segments that may stand before a JPEG's frame, besides APP0 to APP15 (E0 to EF): DHT, DAC, DQT, DRI and COM.
 * Anything else is refused. A decoder reads some other markers differently (`FF 00` is no segment to it), and would
 * then find another frame than the one whose size was checked here.
 */
const JPEG_HEADER_SEGMENTS: ReadonlySet<number> = new Set([0xc4, 0xcc, 0xdb, 0xdd, 0xfe]);

/** A JPEG's size is in its start-of-frame segment, after however many others. */
function jpegSize(data: Buffer): Size | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) return null;
  let at = 2;
  while (at + 9 <= data.length) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1] as number;
    // A fill byte before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Markers without a length: TEM and the restart markers.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    // SOF0 to SOF15, but for DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
    }
    // The start of the scan or the end of the image among them: no frame came before it.
    if (!JPEG_HEADER_SEGMENTS.has(marker) && !(marker >= 0xe0 && marker <= 0xef)) return null;
    const length = data.readUInt16BE(at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

/** A WebP is a `RIFF` file; its first chunk says which of the three kinds it is, and where the size is. */
function webpSize(data: Buffer): Size | null {
  if (data.length < 30 || data.toString('latin1', 0, 4) !== 'RIFF' || data.toString('latin1', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunk = data.toString('latin1', 12, 16);
  if (chunk === 'VP8 ') {
    if (data[23] !== 0x9d || data[24] !== 0x01 || data[25] !== 0x2a) return null;
    return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    if (data[20] !== 0x2f) return null;
    const bits = data.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') return { width: data.readUIntLE(24, 3) + 1, height: data.readUIntLE(27, 3) + 1 };
  return null;
}

const readers: readonly [PictureType, (data: Buffer) => Size | null][] = [
  ['image/png', pngSize],
  ['image/jpeg', jpegSize],
  ['image/webp', webpSize],
];

/** The type and size a picture's header declares, or `null` for bytes that are none of the three. */
export function sniffPicture(data: Buffer): (Size & { contentType: PictureType }) | null {
  for (const [contentType, sizeOf] of readers) {
    const size = sizeOf(data);
    if (size) return { contentType, ...size };
  }
  return null;
}

const refuse = (message: string) => new ValidationException([{ path: ['file'], message }]);

/**
 * The body of an upload as a picture that may be stored (#700). What it is comes from its bytes, never from the
 * `Content-Type` or a file name, so what is later served as an image is one. `body` is whatever the request's parser
 * left: bytes only when the request said it was one of the three formats.
 */
export function readPicture(body: unknown): UploadedFile {
  if (!Buffer.isBuffer(body) || body.length === 0) throw refuse('Send a PNG, JPEG or WebP picture');
  if (body.length > PICTURE_MAX_BYTES) throw refuse('The picture is too large');
  const found = sniffPicture(body);
  if (!found || found.width < 1 || found.height < 1) throw refuse('Send a PNG, JPEG or WebP picture');
  if (found.width > PICTURE_MAX_SIDE || found.height > PICTURE_MAX_SIDE) {
    throw refuse(`The picture may be ${PICTURE_MAX_SIDE} pixels wide and high at most`);
  }
  return { contentType: found.contentType, data: body };
}
