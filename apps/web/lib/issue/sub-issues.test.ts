import { describe, expect, it } from 'vitest';
import { id } from '../local-db/testing';
import {
  canBeSubIssueOf,
  canHaveSubIssues,
  isAddableSubIssue,
  parentRemovedText,
  parentSetText,
  progressLabel,
  progressText,
  setParentArgs,
  subIssueAddedText,
  subIssueArgs,
} from './sub-issues';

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

describe('canBeSubIssueOf (the server rule of invalid_parent)', () => {
  const parent = { id: id('d1'), project_id: id('c1'), parent_id: null };
  const issue = { id: id('d2'), project_id: id('c1'), parent_id: null };

  it('accepts another issue of the same project when the parent is top level and the issue has no sub-issues', () => {
    expect(canBeSubIssueOf(issue, parent, false)).toBe(true);
  });

  it('refuses the issue itself, another project, a parent that is a sub-issue and an issue with sub-issues', () => {
    expect(canBeSubIssueOf(parent, parent, false)).toBe(false);
    expect(canBeSubIssueOf({ ...issue, project_id: id('c2') }, parent, false)).toBe(false);
    expect(canBeSubIssueOf(issue, { ...parent, parent_id: id('d9') }, false)).toBe(false);
    expect(canBeSubIssueOf(issue, parent, true)).toBe(false);
  });

  it('accepts an issue that has a parent already: it moves under the new one', () => {
    expect(canBeSubIssueOf({ ...issue, parent_id: id('d9') }, parent, false)).toBe(true);
  });
});

describe('isAddableSubIssue (what "Add existing issue…" lists)', () => {
  const parent = { id: id('d1'), project_id: id('c1'), parent_id: null };
  const candidate = { id: id('d2'), project_id: id('c1'), parent_id: null };

  it('lists a top-level issue of the project with no sub-issues', () => {
    expect(isAddableSubIssue(candidate, parent, false)).toBe(true);
  });

  it('leaves out a sub-issue already, of this issue or of another', () => {
    expect(isAddableSubIssue({ ...candidate, parent_id: parent.id }, parent, false)).toBe(false);
    expect(isAddableSubIssue({ ...candidate, parent_id: id('d9') }, parent, false)).toBe(false);
  });

  it('leaves out what the server would refuse: an issue with sub-issues, another project, the issue itself', () => {
    expect(isAddableSubIssue(candidate, parent, true)).toBe(false);
    expect(isAddableSubIssue({ ...candidate, project_id: id('c2') }, parent, false)).toBe(false);
    expect(isAddableSubIssue(parent, parent, false)).toBe(false);
  });
});

describe('setParentArgs and the words of the change', () => {
  it('names the issue and its new parent, or null for none', () => {
    expect(setParentArgs(id('d2'), id('d1'))).toEqual({ issue_id: id('d2'), parent_id: id('d1') });
    expect(setParentArgs(id('d2'), null)).toEqual({ issue_id: id('d2'), parent_id: null });
  });

  it('says what happened with the IDs people read', () => {
    expect(subIssueAddedText('WEB-43')).toBe('WEB-43 added as a sub-issue');
    expect(parentSetText('WEB-43')).toBe('Parent set to WEB-43');
    expect(parentRemovedText).toBe('Parent removed');
  });
});
