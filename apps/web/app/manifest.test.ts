import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from './manifest';

const web = path.join(import.meta.dirname, '..');

/** Width and height of a PNG, from its header. */
async function pngSize(file: string) {
  const bytes = await readFile(path.join(web, file));
  expect(bytes.subarray(1, 4).toString()).toBe('PNG');
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

describe('the web app manifest', () => {
  it('can be installed: a name, a start page, a window of its own and icons of 192 and 512 px', () => {
    const value = manifest();
    expect(value).toMatchObject({ name: 'Thrustq', start_url: '/', scope: '/', display: 'standalone' });
    expect(value.icons?.map((icon) => `${icon.sizes} ${icon.purpose}`)).toEqual([
      '192x192 any',
      '512x512 any',
      '512x512 maskable',
    ]);
  });

  it('names icon files that exist at their sizes', async () => {
    for (const icon of manifest().icons ?? []) {
      expect(await pngSize(`public${icon.src}`)).toBe(icon.sizes);
    }
    expect(await pngSize('app/apple-icon.png')).toBe('180x180');
  });

  it('copies the icons into the production image', async () => {
    expect(await readFile(path.join(web, 'Dockerfile'), 'utf8')).toContain('apps/web/public ./apps/web/public');
  });
});
