import { mutationRegistry } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { mutationHandlers, notImplementedMutations } from './index.js';

describe('mutation handlers', () => {
  it('cover the registry exactly: each name has a handler or is listed as not implemented, never both', () => {
    const implemented = Object.keys(mutationHandlers);
    const pending: readonly string[] = notImplementedMutations;
    expect(new Set(pending).size).toBe(pending.length);
    expect(implemented.filter((name) => pending.includes(name))).toEqual([]);
    expect([...implemented, ...pending].sort()).toEqual([...mutationRegistry.names].sort());
  });
});
