import { describe, expect, it } from 'vitest';
import { planStructure } from './structure.ts';

const link = (ref: string, parentRef: string | null = null) => ({ ref, parentRef });

describe('the one level rule', () => {
  it('keeps a parent link when the issue has no sub-issues of its own, and orders a parent before its sub-issues', () => {
    const structure = planStructure([link('ENG-3', 'ENG-1'), link('ENG-1'), link('ENG-2'), link('ENG-4', 'ENG-1')]);
    expect(Object.fromEntries(structure.parentOf)).toEqual({
      'ENG-1': null,
      'ENG-2': null,
      'ENG-3': 'ENG-1',
      'ENG-4': 'ENG-1',
    });
    expect(structure.order).toEqual(['ENG-1', 'ENG-3', 'ENG-4', 'ENG-2']);
    expect(structure.dropped).toEqual([]);
  });

  it('makes an issue with sub-issues of its own top-level, and keeps the whole chain for the header', () => {
    const structure = planStructure([link('A'), link('B', 'A'), link('C', 'B')]);
    expect(Object.fromEntries(structure.parentOf)).toEqual({ A: null, B: null, C: 'B' });
    expect(structure.dropped).toEqual(['B']);
    expect(structure.ancestorsOf('C')).toEqual(['B', 'A']);
    expect(structure.ancestorsOf('A')).toEqual([]);
    expect(structure.order).toEqual(['A', 'B', 'C']);
  });

  it('ignores a parent that is not among the issues, and a parent that is the issue itself', () => {
    const structure = planStructure([link('A', 'MISSING'), link('B', 'B')]);
    expect(Object.fromEntries(structure.parentOf)).toEqual({ A: null, B: null });
    expect(structure.ancestorsOf('A')).toEqual([]);
  });

  it('breaks a loop instead of running for ever', () => {
    const structure = planStructure([link('A', 'B'), link('B', 'A')]);
    expect([...structure.parentOf.values()].filter((parent) => parent !== null).length).toBeLessThan(2);
    expect(structure.order).toHaveLength(2);
  });

  it('never puts a sub-issue before its parent, so a limit never cuts one from its parent', () => {
    const structure = planStructure([link('C', 'A'), link('B', 'A'), link('A'), link('D')]);
    for (let limit = 1; limit <= structure.order.length; limit++) {
      const made = new Set(structure.order.slice(0, limit));
      for (const ref of made) {
        const parent = structure.parentOf.get(ref) ?? null;
        if (parent !== null) expect(made.has(parent)).toBe(true);
      }
    }
  });
});
