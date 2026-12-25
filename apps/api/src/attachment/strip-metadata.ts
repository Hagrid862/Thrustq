import { crc32 } from 'node:zlib';

// Takes out of a picture what was written about it and not drawn (#776): where and when a photo was taken, by what
// camera, its comments and its thumbnails. JPEG, PNG, WebP and GIF, told by their first bytes. The pixels are kept byte
// for byte, and so are the colour profile and which way up the picture is. A file that is none of the four, or that
// can't be read as the one it says it is, is kept as it was sent.

/**
 * The most segments, chunks or blocks one file may have. Far above any photo or animation of 10 MB a camera or an
 * editor writes; a file made of millions of tiny ones would take a gigabyte of memory to take apart.
 */
const MAX_PARTS = 65_536;

const startsWith = (data: Buffer, text: string, at = 0) => data.toString('latin1', at, at + text.length) === text;

/** A TIFF block that says one thing, which way up the picture is. */
function orientationTiff(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x0112, 10);
  tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(orientation, 18);
  return tiff;
}

/** The orientation an EXIF block gives, 2 to 8; `null` for upright, none, or a block that can't be read. */
function orientationOf(tiff: Buffer): number | null {
  if (tiff.length < 8) return null;
  const little = startsWith(tiff, 'II');
  if (!little && !startsWith(tiff, 'MM')) return null;
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  const directory = u32(4);
  if (directory + 2 > tiff.length) return null;
  const entries = u16(directory);
  for (let entry = 0; entry < entries; entry++) {
    const at = directory + 2 + entry * 12;
    if (at + 12 > tiff.length) return null;
    if (u16(at) !== 0x0112) continue;
    const value = u16(at + 8);
    return value >= 2 && value <= 8 ? value : null;
  }
  return null;
}

/** Whether a JPEG's application or comment segment is kept: the JFIF header, the colour profile and Adobe's. */
function keptJpegSegment(marker: number, body: Buffer): boolean {
  if (marker === 0xfe) return false;
  if (marker < 0xe0 || marker > 0xef) return true;
  if (marker === 0xe0) return startsWith(body, 'JFIF\0');
  if (marker === 0xe2) return startsWith(body, 'ICC_PROFILE\0');
  return marker === 0xee;
}

/**
 * Segment by segment, through the scans too, up to the end of the image. What follows the end goes: cameras put second
 * pictures and films there, with metadata of their own.
 */
function stripJpeg(data: Buffer): Buffer {
  const kept: Buffer[] = [];
  let orientation: number | null = null;
  let at = 2;
  while (at + 2 <= data.length) {
    if (kept.length >= MAX_PARTS) return data;
    // Stray bytes between segments: decoders go on to the next marker, and so does this.
    if (data[at] !== 0xff) {
      const next = data.indexOf(0xff, at);
      if (next < 0) break;
      at = next;
      continue;
    }
    const marker = data[at + 1] as number;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // A stuffed byte outside a scan is stray too.
    if (marker === 0x00) {
      at += 2;
      continue;
    }
    if (marker === 0xd9) {
      kept.push(data.subarray(at, at + 2));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      kept.push(data.subarray(at, at + 2));
      at += 2;
      continue;
    }
    if (at + 4 > data.length) return data;
    const length = data.readUInt16BE(at + 2);
    let end = at + 2 + length;
    if (length < 2 || end > data.length) return data;
    const body = data.subarray(at + 4, end);
    if (marker === 0xe1 && startsWith(body, 'Exif\0\0')) orientation ??= orientationOf(body.subarray(6));
    if (keptJpegSegment(marker, body)) {
      // The scan that follows a start-of-scan runs to the next marker that is not a stuffed byte or a restart.
      if (marker === 0xda) {
        while (end < data.length) {
          if (data[end] === 0xff) {
            const next = data[end + 1];
            if (next !== undefined && next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break;
          }
          end += 1;
        }
      }
      kept.push(data.subarray(at, end));
    }
    at = end;
  }
  if (orientation !== null) {
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), orientationTiff(orientation)]);
    const header = Buffer.from([0xff, 0xe1, 0, exif.length + 2]);
    // After a JFIF header, which must come first.
    const after = kept[0]?.[1] === 0xe0 ? 1 : 0;
    kept.splice(after, 0, Buffer.concat([header, exif]));
  }
  return Buffer.concat([data.subarray(0, 2), ...kept]);
}

const PNG_TEXT: ReadonlySet<string> = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function pngChunk(type: string, body: Buffer): Buffer {
  const chunk = Buffer.alloc(body.length + 12);
  chunk.writeUInt32BE(body.length, 0);
  chunk.write(type, 4, 'latin1');
  body.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, body.length + 8)), body.length + 8);
  return chunk;
}

function stripPng(data: Buffer): Buffer {
  const kept: Buffer[] = [data.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= data.length) {
    if (kept.length >= MAX_PARTS) return data;
    const end = at + 12 + data.readUInt32BE(at);
    if (end > data.length) return data;
    const type = data.toString('latin1', at + 4, at + 8);
    if (type === 'eXIf') {
      const orientation = orientationOf(data.subarray(at + 8, end - 4));
      if (orientation !== null) kept.push(pngChunk('eXIf', orientationTiff(orientation)));
    } else if (!PNG_TEXT.has(type)) {
      kept.push(data.subarray(at, end));
    }
    at = end;
    if (type === 'IEND') return Buffer.concat(kept);
  }
  return data;
}

function stripWebp(data: Buffer): Buffer {
  const chunks: { type: string; body: Buffer }[] = [];
  let orientation: number | null = null;
  const end = Math.min(data.length, 8 + data.readUInt32LE(4));
  let at = 12;
  while (at + 8 <= end) {
    if (chunks.length >= MAX_PARTS) return data;
    const type = data.toString('latin1', at, at + 4);
    const size = data.readUInt32LE(at + 4);
    if (at + 8 + size > end) return data;
    const body = data.subarray(at + 8, at + 8 + size);
    if (type === 'EXIF') {
      // With the `Exif\0\0` of a JPEG in front or without it, as writers differ.
      orientation ??= orientationOf(startsWith(body, 'Exif\0\0') ? body.subarray(6) : body);
    } else if (type !== 'XMP ') {
      chunks.push({ type, body });
    }
    at += 8 + size + (size % 2);
  }
  // No picture within the size the file says it has: it is not one to rewrite.
  if (!chunks.some(({ type }) => type === 'VP8 ' || type === 'VP8L' || type === 'ANMF')) return data;
  const extended = chunks[0]?.type === 'VP8X' ? chunks[0] : undefined;
  if (extended && extended.body.length >= 1) {
    const body = Buffer.from(extended.body);
    // The flags that announce EXIF (0x08) and XMP (0x04).
    body[0] = ((body[0] as number) & ~0x0c) | (orientation === null ? 0 : 0x08);
    extended.body = body;
    if (orientation !== null) chunks.push({ type: 'EXIF', body: orientationTiff(orientation) });
  }
  const written = chunks.map(({ type, body }) => {
    const chunk = Buffer.alloc(8 + body.length + (body.length % 2));
    chunk.write(type, 0, 'latin1');
    chunk.writeUInt32LE(body.length, 4);
    body.copy(chunk, 8);
    return chunk;
  });
  const header = Buffer.from(data.subarray(0, 12));
  header.writeUInt32LE(4 + written.reduce((sum, chunk) => sum + chunk.length, 0), 4);
  return Buffer.concat([header, ...written]);
}

/** The end of a run of length-prefixed sub-blocks that starts at `at`, its closing zero included; `null` when cut off. */
function subBlocksEnd(data: Buffer, at: number): number | null {
  let next = at;
  while (next < data.length) {
    const size = data[next] as number;
    next += 1 + size;
    if (size === 0) return next;
  }
  return null;
}

const colorTable = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 0x07) + 1) : 0);

/** Keeps the pictures, their timing, the loop count and the colour profile; drops comments and XMP. */
function stripGif(data: Buffer): Buffer {
  if (data.length < 13) return data;
  let at = 13 + colorTable(data[10] as number);
  const kept: Buffer[] = [data.subarray(0, at)];
  while (at < data.length) {
    if (kept.length >= MAX_PARTS) return data;
    const introducer = data[at];
    if (introducer === 0x3b) {
      kept.push(data.subarray(at, at + 1));
      return Buffer.concat(kept);
    }
    let end: number | null = null;
    let keep = true;
    if (introducer === 0x21) {
      const label = data[at + 1];
      end = subBlocksEnd(data, at + 2);
      keep = label !== 0xfe && !(label === 0xff && startsWith(data, 'XMP DataXMP', at + 3));
    } else if (introducer === 0x2c && at + 10 <= data.length) {
      // The descriptor, its colour table, the code size, then the pixels.
      end = subBlocksEnd(data, at + 10 + colorTable(data[at + 9] as number) + 1);
    }
    if (end === null) return data;
    if (keep) kept.push(data.subarray(at, end));
    at = end;
  }
  return data;
}

/** The file without its metadata; the same buffer's bytes for a file there is nothing to take from. */
export function stripMetadata(data: Buffer): Buffer {
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return stripJpeg(data);
  if (data.length >= 8 && data[0] === 0x89 && startsWith(data, 'PNG\r\n\x1a\n', 1)) return stripPng(data);
  if (data.length >= 12 && startsWith(data, 'RIFF') && startsWith(data, 'WEBP', 8)) return stripWebp(data);
  if (startsWith(data, 'GIF87a') || startsWith(data, 'GIF89a')) return stripGif(data);
  return data;
}
