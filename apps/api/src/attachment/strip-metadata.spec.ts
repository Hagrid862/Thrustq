import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { contentTypeOf } from './read-file.js';
import { stripMetadata } from './strip-metadata.js';

const SECRET = 'Kraków 50.06N';
const text = (value: string) => Buffer.from(value, 'latin1');

/** A little-endian EXIF block with an orientation and, after it, a place that must not survive. */
function tiff(orientation: number) {
  const block = Buffer.alloc(26);
  block.write('II', 0, 'latin1');
  block.writeUInt16LE(42, 2);
  block.writeUInt32LE(8, 4);
  block.writeUInt16LE(1, 8);
  block.writeUInt16LE(0x0112, 10);
  block.writeUInt16LE(3, 12);
  block.writeUInt32LE(1, 14);
  block.writeUInt16LE(orientation, 18);
  return Buffer.concat([block, text(SECRET)]);
}

const segment = (marker: number, body: Buffer) => {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};

describe('stripMetadata', () => {
  const frame = segment(0xc0, Buffer.from([8, 0, 2, 0, 3, 1, 1, 0x11, 0]));
  const scan = Buffer.concat([
    segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.from([1, 0xff, 0, 2, 0xff, 0xd0, 3]),
  ]);
  const jfif = segment(0xe0, text('JFIF\0\x01\x02\0\0\x01\0\x01\0\0'));
  const icc = segment(0xe2, text('ICC_PROFILE\0\x01\x01profile'));
  const jpeg = (...segments: Buffer[]) => Buffer.concat([Buffer.from([0xff, 0xd8]), ...segments]);
  const end = Buffer.from([0xff, 0xd9]);

  it('takes EXIF, XMP, IPTC and comments out of a JPEG, keeps the profile, and drops what follows its end', () => {
    const photo = jpeg(
      jfif,
      segment(0xe1, Buffer.concat([text('Exif\0\0'), tiff(1)])),
      segment(0xe1, text(`http://ns.adobe.com/xap/1.0/\0${SECRET}`)),
      icc,
      segment(0xed, text(SECRET)),
      segment(0xfe, text(SECRET)),
      frame,
      scan,
      segment(0xfe, text(SECRET)),
      scan,
      end,
      text(`second picture with ${SECRET}`),
    );
    const stripped = stripMetadata(photo);
    expect(stripped).toEqual(jpeg(jfif, icc, frame, scan, scan, end));
    expect(contentTypeOf(stripped)).toBe('image/jpeg');
    // Once stripped there is nothing left to take.
    expect(stripMetadata(stripped)).toEqual(stripped);
  });

  it('keeps which way up a JPEG is, and nothing else of its EXIF', () => {
    const stripped = stripMetadata(
      jpeg(jfif, segment(0xe1, Buffer.concat([text('Exif\0\0'), tiff(6)])), frame, scan, end),
    );
    expect(stripped.includes(text(SECRET))).toBe(false);
    const at = stripped.indexOf(text('Exif\0\0'));
    expect(at).toBeGreaterThan(stripped.indexOf(text('JFIF')));
    const block = stripped.subarray(at + 6);
    expect([block.toString('latin1', 0, 2), block.readUInt16BE(10), block.readUInt16BE(18)]).toEqual(['MM', 0x0112, 6]);
    expect(contentTypeOf(stripped)).toBe('image/jpeg');
  });

  const chunk = (type: string, body: Buffer) => {
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, 'latin1');
    body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, body.length + 8)), body.length + 8);
    return out;
  };

  it('takes the text, time and EXIF chunks out of a PNG and keeps its orientation', () => {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const header = chunk('IHDR', Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0]));
    const pixels = chunk('IDAT', text('pixels'));
    const last = chunk('IEND', Buffer.alloc(0));
    const plain = Buffer.concat([signature, header, pixels, last]);
    const photo = Buffer.concat([
      signature,
      header,
      chunk('tEXt', text(`Comment\0${SECRET}`)),
      chunk('iTXt', text(SECRET)),
      chunk('zTXt', text(SECRET)),
      chunk('tIME', Buffer.alloc(7)),
      chunk('eXIf', tiff(1)),
      pixels,
      last,
      text(SECRET),
    ]);
    expect(stripMetadata(photo)).toEqual(plain);
    const turned = stripMetadata(Buffer.concat([signature, header, chunk('eXIf', tiff(8)), pixels, last]));
    expect(turned.includes(text(SECRET))).toBe(false);
    const at = turned.indexOf(text('eXIf'));
    expect(turned.readUInt16BE(at + 4 + 18)).toBe(8);
  });

  const riff = (type: string, body: Buffer) => {
    const out = Buffer.alloc(8 + body.length + (body.length % 2));
    out.write(type, 0, 'latin1');
    out.writeUInt32LE(body.length, 4);
    body.copy(out, 8);
    return out;
  };
  const webp = (...chunks: Buffer[]) => riff('RIFF', Buffer.concat([text('WEBP'), ...chunks]));

  it('takes EXIF and XMP out of a WebP and clears the flags that announce them', () => {
    const vp8x = (flags: number) => riff('VP8X', Buffer.from([flags, 0, 0, 0, 1, 0, 0, 1, 0, 0]));
    const image = riff('VP8 ', text('odd'));
    const photo = webp(vp8x(0x2c), image, riff('EXIF', tiff(1)), riff('XMP ', text(SECRET)));
    expect(stripMetadata(photo)).toEqual(webp(vp8x(0x20), image));
    const turned = stripMetadata(webp(vp8x(0x08), image, riff('EXIF', tiff(3))));
    expect(turned.includes(text(SECRET))).toBe(false);
    expect(turned.subarray(20, 21)).toEqual(Buffer.from([0x08]));
    expect(turned.indexOf(text('EXIF'))).toBeGreaterThan(0);
    expect(turned.readUInt32LE(4)).toBe(turned.length - 8);
  });

  it('takes comments and XMP out of a GIF and keeps its animation', () => {
    const header = Buffer.concat([text('GIF89a'), Buffer.from([1, 0, 1, 0, 0x80, 0, 0]), Buffer.alloc(6, 7)]);
    const loop = Buffer.concat([Buffer.from([0x21, 0xff, 11]), text('NETSCAPE2.0'), Buffer.from([3, 1, 0, 0, 0])]);
    const timing = Buffer.from([0x21, 0xf9, 4, 0, 10, 0, 0, 0]);
    const image = Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0]);
    const comment = Buffer.concat([Buffer.from([0x21, 0xfe, SECRET.length]), text(SECRET), Buffer.from([0])]);
    const xmp = Buffer.concat([Buffer.from([0x21, 0xff, 11]), text('XMP DataXMP'), Buffer.from([2, 65, 66, 0])]);
    const trailer = Buffer.from([0x3b]);
    const photo = Buffer.concat([header, loop, comment, xmp, timing, image, trailer, text(SECRET)]);
    expect(stripMetadata(photo)).toEqual(Buffer.concat([header, loop, timing, image, trailer]));
  });

  it('goes past stray bytes between the segments of a JPEG, as decoders do', () => {
    const exif = segment(0xe1, Buffer.concat([text('Exif\0\0'), tiff(1)]));
    const photo = jpeg(jfif, Buffer.from([0x00]), exif, Buffer.from([0x12, 0xff, 0x00]), frame, scan, end);
    expect(stripMetadata(photo)).toEqual(jpeg(jfif, frame, scan, end));
  });

  it('keeps a file of more parts than any picture has as it was sent', () => {
    const photo = jpeg(Buffer.alloc(200_000, Buffer.from([0xff, 0xd0])), segment(0xfe, text(SECRET)), end);
    expect(stripMetadata(photo)).toBe(photo);
  });

  it('keeps a WebP whose size leaves no room for its picture as it was sent', () => {
    const photo = webp(riff('VP8 ', text('odd')));
    photo.writeUInt32LE(0, 4);
    expect(stripMetadata(photo)).toEqual(photo);
  });

  it('keeps a file that is no picture, or that it can’t read, as it was sent', () => {
    for (const file of [
      text('plain text'),
      jpeg(Buffer.from([0x00, 0x01, 0x02, 0x03])),
      jpeg(Buffer.from([0xff, 0xe1, 0xff, 0xff, 0x00])),
      Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), text('broken chunk!')]),
      webp(Buffer.concat([text('EXIF'), Buffer.from([0xff, 0xff, 0, 0])])),
      text('GIF89a'),
    ]) {
      expect(stripMetadata(file)).toEqual(file);
    }
  });
});
