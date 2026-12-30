import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, rows, WEB } from '../local-db/testing';
import { Query } from '../store';
import { ISSUE, issueRows } from '../store/issue-fixture';
import { Store } from '../store/store';
import {
  archiveRequests,
  deleteRequests,
  deleteWarning,
  duplicableSubIssues,
  duplicateArgs,
  duplicateMilestones,
} from './lifecycle';
import { trashNote } from './trash';

const SUB = id('d5');
const ARCHIVED_SUB = id('d6');
const AT = '2026-12-20T10:00:00.000Z';

function queryWithSubIssues(subMilestone: string | null = null): Query {
  const sub = {
    ...rows.issue(SUB, WEB, 43),
    title: 'Sub',
    parent_id: ISSUE,
    milestone_id: subMilestone,
  } as SyncRow<'issue'>;
  const archived = {
    ...rows.issue(ARCHIVED_SUB, WEB, 44),
    title: 'Old sub',
    parent_id: ISSUE,
    archived_at: AT,
  } as SyncRow<'issue'>;
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, issue: [...issueRows.issue, sub, archived] });
    tx.setStatus('ready');
  });
  return new Query(store);
}

const counter = () => {
  let n = 0;
  return () => `new-${++n}`;
};

describe('delete and archive requests', () => {
  const issues = [rows.issue(SUB, WEB, 43), { ...rows.issue(ARCHIVED_SUB, WEB, 44), archived_at: AT }];

  it('sends one mutation per issue', () => {
    expect(deleteRequests(issues).map((request) => request.request)).toEqual([
      { name: 'issue.delete', args: { issue_id: SUB } },
      { name: 'issue.delete', args: { issue_id: ARCHIVED_SUB } },
    ]);
  });

  it('leaves out what is archived already', () => {
    expect(archiveRequests(issues).map((request) => request.issueId)).toEqual([SUB]);
  });
});

describe('duplicate', () => {
  it('copies what a person chose, and nothing of the past', () => {
    const [first, ...rest] =
      duplicateArgs(queryWithSubIssues(), ISSUE, { withSubIssues: false, newId: counter() }) ?? [];
    expect(rest).toEqual([]);
    expect(first).toMatchObject({ id: 'new-1', project_id: WEB, title: 'Fix the login', priority: 'medium' });
    expect(first?.label_ids).toHaveLength(1);
    expect(first).not.toHaveProperty('parent_id');
  });

  it('copies the estimate only where the team’s scale still has it', () => {
    const copyOf = (scale: 'none' | 'fibonacci', estimate: number) => {
      const store = new Store();
      store.batch((tx) => {
        tx.replaceConfirmed({
          ...issueRows,
          team: issueRows.team.map((team) => ({ ...team, estimate_scale: scale })),
          issue: issueRows.issue.map((issue) => ({ ...issue, estimate })),
        });
        tx.setStatus('ready');
      });
      return duplicateArgs(new Query(store), ISSUE, { withSubIssues: false, newId: counter() })?.[0];
    };
    expect(copyOf('fibonacci', 8)?.estimate).toBe(8);
    expect(copyOf('fibonacci', 4)).not.toHaveProperty('estimate');
    expect(copyOf('none', 8)).not.toHaveProperty('estimate');
  });

  it('gives the copy’s files ids of their own, and says where their bytes are (#776)', () => {
    const file = id('f1');
    const store = new Store();
    store.batch((tx) => {
      tx.replaceConfirmed({
        ...issueRows,
        issue: issueRows.issue.map((issue) => ({
          ...issue,
          description: `![a](/api/attachments/${file}) and [again](/api/attachments/${file.toUpperCase()})`,
        })),
      });
      tx.setStatus('ready');
    });
    const fresh = [id('f7'), id('f8')];
    const [copy] =
      duplicateArgs(new Query(store), ISSUE, { withSubIssues: false, newId: () => fresh.shift() as string }) ?? [];
    // The first new id is the issue's.
    expect(copy?.attachment_copies).toEqual([{ id: id('f8'), source_id: file }]);
    expect(copy?.description).toBe(`![a](/api/attachments/${id('f8')}) and [again](/api/attachments/${id('f8')})`);
  });

  it('takes the sub-issues that are not archived, under the copy', () => {
    const query = queryWithSubIssues();
    expect(duplicableSubIssues(query, ISSUE).map((issue) => issue.id)).toEqual([SUB]);
    const all = duplicateArgs(query, ISSUE, { withSubIssues: true, newId: counter() }) ?? [];
    expect(all.map((args) => [args.id, args.title, args.parent_id])).toEqual([
      ['new-1', 'Fix the login', undefined],
      ['new-2', 'Sub', 'new-1'],
    ]);
  });

  it('sets each copy in the milestone of its original', () => {
    const query = queryWithSubIssues(id('e1'));
    const copies = duplicateArgs(query, ISSUE, { withSubIssues: true, newId: counter() }) ?? [];
    expect(duplicateMilestones(query, ISSUE, copies)).toEqual([{ issue_id: 'new-2', milestone_id: id('e1') }]);
  });

  it('is nothing for an issue the copy does not hold', () => {
    expect(duplicateArgs(queryWithSubIssues(), id('dd'), { withSubIssues: true, newId: counter() })).toBeNull();
  });
});

describe('the words', () => {
  it('says what goes, for how long, and what stays', () => {
    expect(deleteWarning(1, 0)).toBe(
      'It moves to the trash with its comments and history, and can be restored for 30 days.',
    );
    expect(deleteWarning(1, 2)).toContain('2 sub-issues stay, as issues of their own.');
    expect(deleteWarning(3, 0)).toContain('3 issues move to the trash with their comments');
  });

  it('says who deleted it and how long it has', () => {
    const now = Date.parse(AT);
    const purge = new Date(now + 12 * 86_400_000).toISOString();
    expect(trashNote({ deleted_by: { id: id('a1'), name: 'Ana' }, purge_at: purge }, now)).toBe(
      'Deleted by Ana · removed in 12 days',
    );
    expect(trashNote({ deleted_by: null, purge_at: AT }, now)).toBe('Removed within a day');
  });
});
