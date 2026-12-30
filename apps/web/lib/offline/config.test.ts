import { RESERVED_WORKSPACE_SLUGS } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { shellConfig } from './config';
import { SHELL_CACHE_PREFIX } from './register';
import { installWorker, type WorkerScope } from './worker';

describe('the settings of the shell worker', () => {
  it('never keeps the pages that are not a workspace', () => {
    expect(shellConfig('abc').notWorkspaces).toBe(RESERVED_WORKSPACE_SLUGS);
  });

  it('names its cache the way sign-out looks for it', () => {
    const scope = { location: { origin: 'http://localhost' }, addEventListener: () => {} } as unknown as WorkerScope;
    expect(installWorker(scope, shellConfig('abc')).cacheName.startsWith(SHELL_CACHE_PREFIX)).toBe(true);
  });
});
