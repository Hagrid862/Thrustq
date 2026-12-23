import { describe, expect, it } from 'vitest';
import {
  branchMatches,
  DEFAULT_GIT_AUTOMATION,
  DEFAULT_GIT_BRANCH_FORMAT,
  type GitAutomation,
  gitAutomationSchema,
  gitBranchFormatSchema,
  gitBranchName,
  gitStatusFor,
} from './git.js';

describe('branch rules', () => {
  it.each([
    ['main', 'main', true],
    ['main', 'mainline', false],
    ['release/*', 'release/1.2/hotfix', true],
    ['release/*', 'release', false],
    ['*-stable', 'v1-stable', true],
    ['a*b*c', 'aXbYbZc', true],
    ['a*b', 'aXc', false],
    ['*', '', true],
    ['v1.0', 'v1x0', false],
  ])('%s against %s is %s', (pattern, branch, expected) => {
    expect(branchMatches(pattern, branch)).toBe(expected);
  });

  it('takes the first rule that matches, and the team’s rule where it says nothing', () => {
    const automation: GitAutomation = {
      ...DEFAULT_GIT_AUTOMATION,
      branchRules: [
        { pattern: 'dev', draft: null, open: null, review: null, merged: 'in_review' },
        { pattern: '*', draft: 'todo', open: null, review: null, merged: 'none' },
      ],
    };
    expect(gitStatusFor(automation, 'merged', 'dev')).toBe('in_review');
    expect(gitStatusFor(automation, 'open', 'dev')).toBe('in_progress');
    expect(gitStatusFor(automation, 'merged', 'main')).toBe('none');
    expect(gitStatusFor(automation, 'draft', 'main')).toBe('todo');
    expect(gitStatusFor(automation, 'merged', null)).toBe('done');
  });

  it('refuses a branch listed twice', () => {
    const rule = { pattern: 'main', draft: null, open: null, review: null, merged: null };
    const input = { ...DEFAULT_GIT_AUTOMATION, branchRules: [rule, rule] };
    expect(gitAutomationSchema.safeParse(input).success).toBe(false);
  });
});

describe('branch names', () => {
  const issue = { key: 'WEB-42', title: 'Filtr: „żółte” chips & more!', name: 'Kim Łęcka', email: 'k@example.test' };

  it('fills the default format with ASCII words', () => {
    expect(gitBranchName(DEFAULT_GIT_BRANCH_FORMAT, issue)).toBe('kim-lecka/web-42-filtr-zolte-chips-more');
  });

  it('uses the address when there is no name, and leaves no stray separator', () => {
    const values = { ...issue, name: null, title: '!!!' };
    expect(gitBranchName(DEFAULT_GIT_BRANCH_FORMAT, values)).toBe('k/web-42');
    expect(gitBranchName('{title}/{key}', values)).toBe('web-42');
    expect(gitBranchName('feature/{title}-{key}', values)).toBe('feature/web-42');
  });

  it('cuts a long title', () => {
    const name = gitBranchName('{key}-{title}', { ...issue, title: 'word '.repeat(100) });
    expect(name.length).toBeLessThanOrEqual('web-42-'.length + 48);
    expect(name.endsWith('-')).toBe(false);
  });

  it.each([
    ['Regression from WEB-12', 'web-42-regression-from-web12'],
    ['Rate limit API 2', 'web-42-rate-limit-api2'],
    ['Handle the empty state when filters are on, WEB-123', 'web-42-handle-the-empty-state-when-filters-are-on-web12'],
  ])('makes no other issue ID of the title %j', (title, expected) => {
    expect(gitBranchName('{key}-{title}', { ...issue, title })).toBe(expected);
  });

  it('gives git no part that ends in .lock', () => {
    expect(gitBranchName('{key}.lock', issue)).toBe('web-42-lock');
    expect(gitBranchName('{title}.lock/{key}', { ...issue, title: 'Yarn' })).toBe('yarn-lock/web-42');
  });

  it.each(['{key}', 'feature/{key}-{title}', '{username}/{key}'])('accepts the format %s', (format) => {
    expect(gitBranchFormatSchema.safeParse(format).success).toBe(true);
  });

  it.each(['{title}', '{key} {title}', '{key};rm', '{key}$(x)', '{key}/{other}', '{key}{title}', 'x{key}', ''])(
    'refuses the format %j',
    (format) => {
      expect(gitBranchFormatSchema.safeParse(format).success).toBe(false);
    },
  );
});
