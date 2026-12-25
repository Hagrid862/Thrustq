import { describe, expect, it } from 'vitest';
import { planRelations } from './relations.ts';
import type { PlannedIssue, PlannedRelation } from './source.ts';

const issue = (ref: string, ...relations: PlannedRelation[]): PlannedIssue => ({
  ref,
  title: ref,
  description: ref,
  status: 'todo',
  labels: [],
  parentRef: null,
  projectKey: null,
  comments: [],
  relations,
});

describe('planRelations', () => {
  it('turns both ends of each kind into one relation, as Thrustq stores it', () => {
    expect(
      planRelations([
        issue('A-1', { type: 'blocks', ref: 'A-2' }, { type: 'duplicated_by', ref: 'A-3' }),
        issue('A-2', { type: 'blocked_by', ref: 'A-1' }, { type: 'related', ref: 'A-3' }),
        issue('A-3', { type: 'duplicate_of', ref: 'A-1' }, { type: 'related', ref: 'A-2' }),
      ]),
    ).toEqual([
      { from: 'A-1', type: 'blocks', to: 'A-2' },
      { from: 'A-3', type: 'duplicate_of', to: 'A-1' },
      { from: 'A-2', type: 'related', to: 'A-3' },
    ]);
  });

  it('gives a related pair the same direction whichever end lists it', () => {
    expect(planRelations([issue('A-2', { type: 'related', ref: 'A-1' })])).toEqual([
      { from: 'A-1', type: 'related', to: 'A-2' },
    ]);
  });

  it('keeps two blocks that point at each other apart, and drops a relation of an issue with itself', () => {
    expect(
      planRelations([
        issue('A-1', { type: 'blocks', ref: 'A-2' }, { type: 'related', ref: 'A-1' }),
        issue('A-2', { type: 'blocks', ref: 'A-1' }),
      ]),
    ).toEqual([
      { from: 'A-1', type: 'blocks', to: 'A-2' },
      { from: 'A-2', type: 'blocks', to: 'A-1' },
    ]);
  });
});
