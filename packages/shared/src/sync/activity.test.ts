import { describe, expect, it } from 'vitest';
import { activityEventKindSchema } from '../issue.js';
import { jobActivityKinds, mutationActivityKinds } from './activity.js';
import { mutationRegistry } from './mutations.js';

describe('mutationActivityKinds', () => {
  it('lists every mutation of the registry, and only those', () => {
    expect(Object.keys(mutationActivityKinds).sort()).toEqual([...mutationRegistry.names].sort());
  });

  it('gives every Activity kind a mutation or a job that writes it', () => {
    const written = new Set([...Object.values(mutationActivityKinds).flat(), ...jobActivityKinds]);
    expect([...written].sort()).toEqual([...activityEventKindSchema.options].sort());
  });

  // Ending a cycle early does by hand what the job does on time, so it writes the job's kind.
  it('keeps the kinds of jobs apart from those of mutations, but for the rollover of `cycle.end`', () => {
    const byMutations = new Set<string>(Object.values(mutationActivityKinds).flat());
    expect(jobActivityKinds.filter((kind) => byMutations.has(kind))).toEqual(['cycle_rollover']);
    expect(mutationActivityKinds['cycle.end']).toEqual(['cycle_rollover']);
  });
});
