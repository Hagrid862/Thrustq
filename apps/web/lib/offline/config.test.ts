import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NOT_WORKSPACES, shellConfig } from './config';
import { SHELL_CACHE_PREFIX } from './register';
import { installWorker, type WorkerScope } from './worker';

const appDir = path.join(import.meta.dirname, '../../app');

describe('the pages the shell never keeps', () => {
  it('has every top-level folder of app/ that is not the workspace group', () => {
    const folders = readdirSync(appDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('('))
      .map((entry) => entry.name);
    // `sw.js` is the worker itself, served by the shell worker's route, and is not a page.
    const missing = folders.filter((name) => name !== 'sw.js' && !NOT_WORKSPACES.includes(name));
    expect(missing).toEqual([]);
  });

  it('names its cache the way sign-out looks for it', () => {
    const scope = { location: { origin: 'http://localhost' }, addEventListener: () => {} } as unknown as WorkerScope;
    expect(installWorker(scope, shellConfig('abc')).cacheName.startsWith(SHELL_CACHE_PREFIX)).toBe(true);
  });
});
