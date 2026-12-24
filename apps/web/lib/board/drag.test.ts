import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, rows, WEB } from '../local-db/testing';
import { issueRows } from '../store/issue-fixture';
import { Query } from '../store/query';
import { Store } from '../store/store';
import {
  canDragIn,
  columnKeyOf,
  columnToSet,
  type DragData,
  dropChange,
  dropTarget,
  isDragData,
  landingIndex,
  movePatch,
  moveRefusal,
} from './drag';

const todo = { grouping: 'status', value: 'todo', name: 'Todo' } as const;
const done = { grouping: 'status', value: 'done', name: 'Done' } as const;
const card: DragData = { issueId: 'i1', key: 'WEB-1', ...todo };

describe('moveRefusal', () => {
  it('refuses the Triage and Duplicate columns, by category or by a team’s own status (#708)', () => {
    const store = new Store();
    store.batch((tx) => tx.replaceConfirmed({ ...issueRows, issue: [rows.issue(id('d99'), WEB, 99)] }));
    const to = (value: string, status?: { id: string; category: 'triage' | 'duplicate' | 'done' }) =>
      moveRefusal(new Query(store), id('d99'), { grouping: 'status', value, ...(status && { status }) } as never);
    expect(to('duplicate')).toContain('Mark as duplicate of');
    expect(to('s1', { id: 's1', category: 'duplicate' })).toContain('Mark as duplicate of');
    expect(to('triage')).toBe('Only new issues wait in triage.');
    expect(to('done')).toBeNull();
  });
});

describe('canDragIn', () => {
  it('drags where a drop is one field of the issue', () => {
    expect(['status', 'priority', 'assignee', 'cycle'].every((grouping) => canDragIn(grouping as 'status'))).toBe(true);
    expect(canDragIn('label')).toBe(false);
    expect(canDragIn('project')).toBe(false);
  });
});

describe('isDragData', () => {
  it('accepts what a card carries and nothing else', () => {
    expect(isDragData(card)).toBe(true);
    expect(isDragData({ ...card, value: 'nope' })).toBe(false);
    expect(isDragData({ issueId: 'i1', ...todo })).toBe(false);
    expect(isDragData(null)).toBe(false);
    expect(isDragData(undefined)).toBe(false);
  });
});

describe('dropTarget', () => {
  it('reads a column, "none" included, and ignores other targets', () => {
    expect(dropTarget(done)).toEqual(done);
    expect(dropTarget({ grouping: 'assignee', value: null, name: 'No assignee' })).not.toBeNull();
    expect(dropTarget({ grouping: 'status', value: null, name: 'x' })).toBeNull();
    expect(dropTarget({ grouping: 'label', value: 'l1', name: 'Bug' })).toBeNull();
    expect(dropTarget(undefined)).toBeNull();
  });
});

describe('columnToSet', () => {
  it('is the column it was dropped on', () => {
    expect(columnToSet(card, done)).toEqual(done);
  });

  it('is nothing for the card’s own column or no column: a drop never reorders', () => {
    expect(columnToSet(card, todo)).toBeNull();
    expect(columnToSet(card, undefined)).toBeNull();
    expect(columnToSet(card, { grouping: 'priority', value: 'high', name: 'High' })).toBeNull();
  });
});

describe('dropChange', () => {
  const end = (overrides: Partial<Parameters<typeof dropChange>[0]> = {}) => ({
    canceled: false,
    source: { data: card },
    target: { data: done },
    ...overrides,
  });

  it('asks for the new column of the dragged issue', () => {
    expect(dropChange(end())).toEqual({ issueId: 'i1', to: { grouping: 'status', value: 'done' } });
  });

  it('asks for nothing when canceled, outside the columns, on its own column or without a card', () => {
    expect(dropChange(end({ canceled: true }))).toBeNull();
    expect(dropChange(end({ target: null }))).toBeNull();
    expect(dropChange(end({ target: { data: todo } }))).toBeNull();
    expect(dropChange(end({ source: null }))).toBeNull();
    expect(dropChange(end({ source: { data: { nope: true } } }))).toBeNull();
  });
});

describe('movePatch and columnKeyOf', () => {
  const issue: SyncRow<'issue'> = { ...rows.issue(id('21'), WEB, 1), priority: 'low', assignee_id: null };

  it('name the field a column stands for', () => {
    expect(movePatch({ grouping: 'priority', value: 'urgent' })).toEqual({ priority: 'urgent' });
    expect(movePatch({ grouping: 'assignee', value: null })).toEqual({ assignee_id: null });
    expect(columnKeyOf(issue, 'priority')).toBe('priority:low');
    expect(columnKeyOf(issue, 'assignee')).toBe('assignee:none');
  });
});

describe('landingIndex', () => {
  const issue = (n: number, overrides: Partial<SyncRow<'issue'>>): SyncRow<'issue'> => ({
    ...rows.issue(id(`1${n}`), WEB, n),
    created_at: `2026-12-0${n}T09:00:00.000Z`,
    ...overrides,
  });
  const high = issue(1, { priority: 'high' });
  const mediumOld = issue(2, { priority: 'medium' });
  const mediumNew = issue(5, { priority: 'medium' });
  const none = issue(4, { priority: 'none' });
  const byId = new Map([high, mediumOld, mediumNew, none].map((row) => [row.id, row]));
  const column = [high.id, mediumNew.id, mediumOld.id, none.id];
  const rowOf = (rowId: string) => byId.get(rowId);

  it('counts the cards that sort before it: priority, then newest', () => {
    const oldest = { created_at: '2026-11-01T09:00:00.000Z' };
    expect(landingIndex(column, issue(3, { priority: 'urgent' }), rowOf)).toBe(0);
    expect(landingIndex(column, issue(3, { priority: 'high', ...oldest }), rowOf)).toBe(1);
    // A medium created between the newer and the older medium issue.
    expect(landingIndex(column, issue(3, { priority: 'medium' }), rowOf)).toBe(2);
    expect(landingIndex(column, issue(3, { priority: 'medium', ...oldest }), rowOf)).toBe(3);
    expect(landingIndex(column, issue(3, { priority: 'none', ...oldest }), rowOf)).toBe(4);
  });

  it('is the same wherever in the column it is dropped: there is no manual position', () => {
    const dragged = issue(3, { priority: 'medium' });
    expect(landingIndex(column, dragged, rowOf)).toBe(landingIndex([...column].reverse(), dragged, rowOf));
  });

  it('does not count the card itself or a card that is gone', () => {
    expect(landingIndex([high.id, 'gone'], high, rowOf)).toBe(0);
  });
});
