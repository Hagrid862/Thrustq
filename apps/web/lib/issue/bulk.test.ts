import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, rows, WEB } from '../local-db/testing';
import {
  assigneeRequests,
  bulkAnnouncement,
  bulkNotice,
  commonValue,
  labelOnAll,
  labelRequests,
  priorityRequests,
  refusedIssues,
  statusRequests,
} from './bulk';
import { moveRequests } from './bulk-move';

const issue = (n: number, overrides: Partial<SyncRow<'issue'>> = {}): SyncRow<'issue'> => ({
  ...rows.issue(id(`2${n}`), WEB, n),
  status: 'todo',
  priority: 'none',
  assignee_id: null,
  ...overrides,
});

describe('what a bulk change sends', () => {
  const issues = [issue(1), issue(2, { status: 'done' }), issue(3)];

  it('is the normal mutation of each issue, and leaves out an issue that already has the value', () => {
    expect(statusRequests(issues, 'done').map(({ request }) => request)).toEqual([
      { name: 'issue.set_status', args: { issue_id: issues[0]?.id, status: 'done' } },
      { name: 'issue.set_status', args: { issue_id: issues[2]?.id, status: 'done' } },
    ]);
    expect(priorityRequests(issues, 'none')).toEqual([]);
    expect(priorityRequests(issues, 'high')).toHaveLength(3);
    expect(assigneeRequests([issue(1, { assignee_id: 'u' }), issue(2)], null)).toHaveLength(1);
  });

  it('names the issue each mutation is about', () => {
    expect(statusRequests(issues, 'done').map(({ issueId }) => issueId)).toEqual([issues[0]?.id, issues[2]?.id]);
  });

  it('puts a label on the issues that lack it, and takes it off all of them when they all have it', () => {
    const has = new Map([[issues[0]?.id as string, new Set(['bug'])]]);
    const labelsOf = (issueId: string) => has.get(issueId) ?? new Set<string>();
    expect(labelRequests(issues, 'bug', labelsOf).map(({ request }) => request.name)).toEqual([
      'issue.add_label',
      'issue.add_label',
    ]);
    expect(labelOnAll(issues, 'bug', labelsOf)).toBe(false);
    const all = () => new Set(['bug']);
    expect(labelOnAll(issues, 'bug', all)).toBe(true);
    expect(labelRequests(issues, 'bug', all).map(({ request }) => request.name)).toEqual([
      'issue.remove_label',
      'issue.remove_label',
      'issue.remove_label',
    ]);
  });

  it('moves the issues the server has numbered and that are not in the project already', () => {
    const unnumbered = issue(3, { number: 0 });
    const there = issue(4, { project_id: id('c2') });
    const moved = moveRequests([issue(1), unnumbered, there], id('c2'));
    expect(moved.map(({ request }) => request)).toEqual([
      { name: 'issue.move', args: { issue_id: issue(1).id, project_id: id('c2') } },
    ]);
  });

  it('knows the value all the issues share', () => {
    expect(commonValue([issue(1), issue(2)], (i) => i.status)).toBe('todo');
    expect(commonValue(issues, (i) => i.status)).toBeUndefined();
    expect(commonValue([], (i) => i.status)).toBeUndefined();
  });

  it('says what changed and for how many issues', () => {
    expect(bulkAnnouncement('Status set to Done', 50)).toBe('Status set to Done: 50 issues');
    expect(bulkAnnouncement('Status set to Done', 1)).toBe('Status set to Done: 1 issue');
  });
});

describe('the one notice of a partial refusal', () => {
  it('says nothing when nothing was refused', () => {
    expect(bulkNotice(50, [])).toBeNull();
  });

  it('is the one-issue notice for one issue', () => {
    expect(bulkNotice(1, [{ key: 'WEB-3', clause: 'you can’t change this' }])).toBe(
      'Couldn’t save WEB-3: you can’t change this.',
    );
  });

  it('names every refused issue with its reason, and how many of the whole', () => {
    expect(
      bulkNotice(50, [
        { key: 'WEB-3', clause: 'you can’t change this' },
        { key: 'WEB-9', clause: 'this project is archived' },
        { key: 'WEB-12', clause: null },
      ]),
    ).toBe('Couldn’t save 3 of 50 issues: WEB-3 (you can’t change this), WEB-9 (this project is archived), WEB-12.');
  });

  it('lists five issues and counts the rest', () => {
    const refused = Array.from({ length: 8 }, (_, n) => ({ key: `WEB-${n + 1}`, clause: null }));
    expect(bulkNotice(20, refused)).toBe('Couldn’t save 8 of 20 issues: WEB-1, WEB-2, WEB-3, WEB-4, WEB-5 and 3 more.');
  });

  it('takes the refused issues of the finished mutations, once each, and not the ones another tab pushed', () => {
    expect(
      refusedIssues([
        { issueId: 'a', key: 'WEB-1', outcome: { status: 'applied', result: {} } },
        { issueId: 'b', key: 'WEB-2', outcome: { status: 'rejected', code: 'forbidden', message: 'no' } },
        { issueId: 'b', key: 'WEB-2', outcome: { status: 'rejected', code: 'archived', message: 'no' } },
        { issueId: 'c', key: 'WEB-3', outcome: { status: 'dropped' } },
        { issueId: 'd', key: 'WEB-4', outcome: { status: 'elsewhere' } },
      ]),
    ).toEqual([
      { key: 'WEB-2', clause: 'you can’t change this' },
      { key: 'WEB-3', clause: null },
    ]);
  });
});
