import { mutationRegistry } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { syncSchemaComponents } from './contract.js';

describe('syncSchemaComponents', () => {
  it('documents the four messages and every mutation', () => {
    const names = Object.keys(syncSchemaComponents());
    expect(names).toEqual(
      expect.arrayContaining(['SyncPullRequest', 'SyncPullResponse', 'SyncPushRequest', 'SyncPushResponse']),
    );
    for (const name of mutationRegistry.names) {
      expect(names).toContain(`SyncMutationArgs.${name}`);
      expect(names).toContain(`SyncMutationResult.${name}`);
    }
  });

  it('keeps the strict request shape in the contract', () => {
    const { SyncPushRequest } = syncSchemaComponents() as Record<string, { additionalProperties?: unknown }>;
    expect(SyncPushRequest?.additionalProperties).toBe(false);
  });
});
