import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findWorkerFiles } from './web-worker-files';

describe('the built files of the web workers', () => {
  it('are the entry script and the chunks the loader is called with, and no other list', async () => {
    const nextDir = await mkdtemp(path.join(tmpdir(), 'next-'));
    try {
      const chunks = path.join(nextDir, 'static/chunks');
      await mkdir(chunks, { recursive: true });
      await writeFile(
        path.join(chunks, 'page.js'),
        'a.v(a.r(1).f("static/chunks/turbopack-worker-x.js",["static/chunks/a.js","static/chunks/b.js"]));' +
          'a.l(["static/chunks/later.js"])',
      );
      expect(await findWorkerFiles(nextDir)).toEqual([
        'static/chunks/turbopack-worker-x.js',
        'static/chunks/a.js',
        'static/chunks/b.js',
      ]);
    } finally {
      await rm(nextDir, { recursive: true, force: true });
    }
  });
});
