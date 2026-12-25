// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearRecentIssues, RECENT_LIMIT, recentIssueIds, recordRecentIssue, subscribeToRecentIssues } from './recent';

describe('recently viewed issues (#699)', () => {
  afterEach(() => {
    clearRecentIssues();
    vi.restoreAllMocks();
  });

  it('keeps the last opened first, once each, up to the limit', () => {
    for (let n = 0; n <= RECENT_LIMIT; n += 1) recordRecentIssue('w', 'u', `i${n}`);
    recordRecentIssue('w', 'u', 'i3');
    const ids = recentIssueIds('w', 'u');
    expect(ids).toHaveLength(RECENT_LIMIT);
    expect(ids[0]).toBe('i3');
    expect(ids.filter((id) => id === 'i3')).toHaveLength(1);
    expect(ids).not.toContain('i0');
  });

  it('is per person and workspace, and the same array until it changes', () => {
    recordRecentIssue('w', 'u', 'a');
    expect(recentIssueIds('w', 'other')).toEqual([]);
    expect(recentIssueIds('other', 'u')).toEqual([]);
    expect(recentIssueIds('w', 'u')).toBe(recentIssueIds('w', 'u'));
  });

  it('tells its subscribers, and forgets everything on clear', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToRecentIssues(listener);
    recordRecentIssue('w', 'u', 'a');
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    recordRecentIssue('w', 'u', 'b');
    expect(listener).toHaveBeenCalledOnce();
    clearRecentIssues();
    expect(recentIssueIds('w', 'u')).toEqual([]);
  });

  it('forgets everyone but the person named', () => {
    recordRecentIssue('w', 'ana', 'a');
    recordRecentIssue('w', 'ben', 'b');
    clearRecentIssues([{ workspaceId: 'w', userId: 'ben' }]);
    expect(recentIssueIds('w', 'ana')).toEqual([]);
    expect(recentIssueIds('w', 'ben')).toEqual(['b']);
  });

  it('reads stored text that is no list as empty', () => {
    window.localStorage.setItem('thrustq-recent-issues:w:u', '{');
    expect(recentIssueIds('w', 'u')).toEqual([]);
  });
});
