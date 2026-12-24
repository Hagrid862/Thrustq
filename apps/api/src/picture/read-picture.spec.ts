import { PICTURE_MAX_BYTES, PICTURE_MAX_SIDE } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { jpegBytes, pngBytes, webpBytes } from '../test/pictures.js';
import { readPicture } from './read-picture.js';

describe('readPicture (#700)', () => {
  it.each([
    ['image/png', pngBytes()],
    ['image/jpeg', jpegBytes()],
    ['image/webp', webpBytes('VP8 ')],
    ['image/webp', webpBytes('VP8L')],
    ['image/webp', webpBytes('VP8X')],
  ])('knows a %s by its bytes', (contentType, data) => {
    expect(readPicture(data)).toEqual({ contentType, data });
  });

  it('takes the segments cameras and editors write before the frame', () => {
    const segment = (marker: number) => Buffer.from([0xff, marker, 0x00, 0x04, 0x00, 0x00]);
    const data = jpegBytes();
    const segments = Buffer.concat([0xe1, 0xe2, 0xee, 0xdb, 0xc4, 0xdd, 0xfe].map(segment));
    const whole = Buffer.concat([data.subarray(0, 2), segments, data.subarray(2)]);
    expect(readPicture(whole)).toEqual({ contentType: 'image/jpeg', data: whole });
  });

  // A decoder takes `FF 00` for data and looks on, where a parser that reads a length after it jumps: the bytes it
  // jumps over could hold a frame of any size.
  it.each([0x00, 0x02, 0xbf, 0xc8, 0xd8, 0xdc, 0xf0])(
    'refuses a JPEG with the marker %i before its frame',
    (marker) => {
      const data = jpegBytes();
      const odd = Buffer.from([0xff, marker, 0x00, 0x04, 0x00, 0x00]);
      expect(() => readPicture(Buffer.concat([data.subarray(0, 2), odd, data.subarray(2)]))).toThrow(
        'The request is not valid',
      );
    },
  );

  it.each([
    ['nothing', undefined],
    ['a parsed JSON body', { data: 'x' }],
    ['an empty body', Buffer.alloc(0)],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['HTML', Buffer.from('<!doctype html><script>alert(1)</script>                ')],
    ['GIF', Buffer.from('GIF89a\u0001\u0000\u0001\u0000                              ')],
    ['a PNG signature alone', pngBytes().subarray(0, 8)],
    ['a JPEG that ends before its frame', Buffer.from([0xff, 0xd8, 0xff, 0xd9])],
    ['a picture of no width', pngBytes(0, 10)],
    ['too many bytes', Buffer.concat([pngBytes(), Buffer.alloc(PICTURE_MAX_BYTES)])],
  ])('refuses %s', (_, body) => {
    expect(() => readPicture(body)).toThrow('The request is not valid');
  });

  it.each([
    ['PNG', pngBytes(PICTURE_MAX_SIDE + 1, 1)],
    ['JPEG', jpegBytes(1, PICTURE_MAX_SIDE + 1)],
    ['WebP', webpBytes('VP8X', PICTURE_MAX_SIDE + 1, 1)],
  ])('refuses a %s whose header declares more pixels than allowed', (_, data) => {
    expect(() => readPicture(data)).toThrow('The request is not valid');
  });
});
