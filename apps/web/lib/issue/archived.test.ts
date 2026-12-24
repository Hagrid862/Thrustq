import { describe, expect, it } from 'vitest';
import { Query } from '../store';
import { ISSUE, issueStore } from '../store/issue-fixture';
import { changesArchived } from './archived';

function setup() {
  const store = issueStore();
  const issue = store.row('issue', ISSUE);
  const project = store.row('project', issue?.project_id ?? '');
  if (!issue || !project) throw new Error('The fixture has no issue');
  store.batch((tx) => tx.putConfirmed('project', { ...project, archived_at: '2026-12-10T00:00:00.000Z' }));
  return { query: new Query(store), projectId: project.id };
}

describe('changesArchived', () => {
  it('refuses what the server refuses for an issue of an archived project', () => {
    const { query, projectId } = setup();
    expect(changesArchived(query, 'issue.set_status', { issue_id: ISSUE })).toBe(true);
    expect(changesArchived(query, 'issue_relation.add', { issue_id: 'other', related_issue_id: ISSUE })).toBe(true);
    expect(changesArchived(query, 'comment.create', { issue_id: ISSUE })).toBe(true);
    expect(changesArchived(query, 'issue.create', { project_id: projectId })).toBe(true);
  });

  it('lets following the issue through, and everything about other things', () => {
    const { query, projectId } = setup();
    expect(changesArchived(query, 'issue.subscribe', { issue_id: ISSUE })).toBe(false);
    expect(changesArchived(query, 'issue.unsubscribe', { issue_id: ISSUE })).toBe(false);
    expect(changesArchived(query, 'issue.set_reminder', { issue_id: ISSUE })).toBe(false);
    expect(changesArchived(query, 'assignment.mark_seen', { issue_id: ISSUE })).toBe(false);
    expect(changesArchived(query, 'project_member.add', { project_id: projectId })).toBe(false);
    expect(changesArchived(query, 'issue.set_status', { issue_id: 'unknown' })).toBe(false);
  });
});
