import { describe, expect, it } from 'vitest';
import { id } from '../local-db/testing';
import { canHaveSubIssues, progressLabel, progressText, subIssueArgs } from './sub-issues';

describe('canHaveSubIssues', () => {
  it('is true for an issue with no parent and false for a sub-issue (one level)', () => {
    expect(canHaveSubIssues({ parent_id: null })).toBe(true);
    expect(canHaveSubIssues({ parent_id: id('d1') })).toBe(false);
  });
});

describe('subIssueArgs', () => {
  it("creates in the parent's project under the parent with a trimmed title and nothing else", () => {
    expect(subIssueArgs({ id: id('d1'), project_id: id('c1') }, '  Write the tests  ', id('d9'))).toEqual({
      id: id('d9'),
      project_id: id('c1'),
      parent_id: id('d1'),
      title: 'Write the tests',
    });
  });
});

describe('progress', () => {
  it('writes done of total and reads it in words', () => {
    expect(progressText({ done: 1, total: 3 })).toBe('1/3');
    expect(progressLabel({ done: 1, total: 3 })).toBe('1 of 3 sub-issues done');
    expect(progressLabel({ done: 0, total: 1 })).toBe('0 of 1 sub-issue done');
  });
});
