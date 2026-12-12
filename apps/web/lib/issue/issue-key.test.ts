import { describe, expect, it } from 'vitest';
import { issueKey } from './issue-key';

describe('issueKey', () => {
  it('joins the prefix and the number', () => {
    expect(issueKey('WEB', { number: 42 })).toBe('WEB-42');
  });

  it('shows ? for an issue the server has not numbered yet', () => {
    expect(issueKey('WEB', { number: 0 })).toBe('WEB-?');
  });
});
