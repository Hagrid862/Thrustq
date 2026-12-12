import { describe, expect, it } from 'vitest';
import { activityEventKindSchema } from '../issue.js';
import { mutationActivityKinds } from './activity.js';
import { mutationRegistry } from './mutations.js';

describe('mutationActivityKinds', () => {
  it('lists every mutation of the registry, and only those', () => {
    expect(Object.keys(mutationActivityKinds).sort()).toEqual([...mutationRegistry.names].sort());
  });

  it('gives every Activity kind a mutation that writes it', () => {
    const written = new Set(Object.values(mutationActivityKinds).flat());
    expect([...written].sort()).toEqual([...activityEventKindSchema.options].sort());
  });
});
