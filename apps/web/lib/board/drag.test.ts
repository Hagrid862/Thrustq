import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, rows, WEB } from '../local-db/testing';
import { type DragData, dropChange, dropTargetStatus, isDragData, landingIndex, statusToSet } from './drag';

const card: DragData = { issueId: 'i1', key: 'WEB-1', status: 'todo' };

describe('isDragData', () => {
  it('accepts what a card carries and nothing else', () => {
    expect(isDragData(card)).toBe(true);
    expect(isDragData({ ...card, status: 'nope' })).toBe(false);
    expect(isDragData({ issueId: 'i1', status: 'todo' })).toBe(false);
    expect(isDragData(null)).toBe(false);
    expect(isDragData(undefined)).toBe(false);
  });
});

describe('dropTargetStatus', () => {
  it('reads the status of a column and ignores other targets', () => {
    expect(dropTargetStatus({ status: 'done' })).toBe('done');
    expect(dropTargetStatus({ status: 'nope' })).toBeNull();
    expect(dropTargetStatus(undefined)).toBeNull();
  });
});

describe('statusToSet', () => {
  it('is the status of the column it was dropped on', () => {
    expect(statusToSet(card, { status: 'in_review' })).toBe('in_review');
  });

  it('is nothing for the card’s own column or no column: a drop never reorders', () => {
    expect(statusToSet(card, { status: 'todo' })).toBeNull();
    expect(statusToSet(card, undefined)).toBeNull();
  });
});

describe('dropChange', () => {
  const end = (overrides: Partial<Parameters<typeof dropChange>[0]> = {}) => ({
    canceled: false,
    source: { data: card },
    target: { data: { status: 'done' } },
    ...overrides,
  });

  it('asks for the new status of the dragged issue', () => {
    expect(dropChange(end())).toEqual({ issueId: 'i1', status: 'done' });
  });

  it('asks for nothing when canceled, outside the columns, on its own column or without a card', () => {
    expect(dropChange(end({ canceled: true }))).toBeNull();
    expect(dropChange(end({ target: null }))).toBeNull();
    expect(dropChange(end({ target: { data: { status: 'todo' } } }))).toBeNull();
    expect(dropChange(end({ source: null }))).toBeNull();
    expect(dropChange(end({ source: { data: { nope: true } } }))).toBeNull();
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
