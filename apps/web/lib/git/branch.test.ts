import { describe, expect, it } from 'vitest';
import { branchCopyDoes, setBranchCopyDoes } from './preference';

describe('copy git branch name preferences', () => {
  it('are off until turned on, each on its own', () => {
    expect(branchCopyDoes('start')).toBe(false);
    setBranchCopyDoes('start', true);
    expect(branchCopyDoes('start')).toBe(true);
    expect(branchCopyDoes('assign')).toBe(false);
    setBranchCopyDoes('start', false);
    expect(branchCopyDoes('start')).toBe(false);
  });
});
