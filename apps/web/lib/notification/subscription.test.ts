import { describe, expect, it } from 'vitest';
import { id, rows } from '../local-db/testing';
import { ISSUE, issueRows } from '../store/issue-fixture';
import { Query } from '../store/query';
import { ANA, BEN } from '../store/sidebar-fixture';
import { Store } from '../store/store';
import type { TableRows } from '../store/tables';
import { selectSubscribed } from './subscription';

// The client's reading of the subscriber rule of #434: WEB-42 was created by Ana and is assigned to Ben.

const CAL = id('a3');

function subscribed(userId: string, overrides: TableRows = {}): boolean {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, ...overrides });
    tx.setStatus('ready');
  });
  return selectSubscribed(new Query(store), userId, ISSUE);
}

const manual = (userId: string, value: boolean) => ({
  issue_subscription: [{ ...rows.subscription(id('b9'), ISSUE, value), user_id: userId }],
});

describe('selectSubscribed', () => {
  it('subscribes the person who created the issue', () => {
    expect(subscribed(ANA)).toBe(true);
  });

  it('subscribes the current assignee', () => {
    expect(subscribed(BEN)).toBe(true);
  });

  it('stops subscribing a person who is no longer the assignee', () => {
    const issue = issueRows.issue.map((row) => (row.id === ISSUE ? { ...row, assignee_id: null } : row));
    expect(subscribed(BEN, { issue })).toBe(false);
  });

  it('subscribes a person who wrote a comment that still exists', () => {
    const comment = { ...rows.comment(id('c9'), ISSUE), author_id: CAL };
    expect(subscribed(CAL, { comment: [comment] })).toBe(true);
  });

  it('does not count a comment on another issue, or one that is gone', () => {
    const other = { ...rows.comment(id('c9'), issueRows.issue[1]?.id as string), author_id: CAL };
    expect(subscribed(CAL, { comment: [other] })).toBe(false);
    expect(subscribed(CAL)).toBe(false);
  });

  it('does not subscribe a person with no tie to the issue', () => {
    expect(subscribed(CAL)).toBe(false);
  });

  it('lets a manual subscribe subscribe anyone (a mention stores one too)', () => {
    expect(subscribed(CAL, manual(CAL, true))).toBe(true);
  });

  it('lets a manual unsubscribe win over creating, being assigned and commenting', () => {
    expect(subscribed(ANA, manual(ANA, false))).toBe(false);
    expect(subscribed(BEN, manual(BEN, false))).toBe(false);
    const comment = { ...rows.comment(id('c9'), ISSUE), author_id: CAL };
    expect(subscribed(CAL, { comment: [comment], ...manual(CAL, false) })).toBe(false);
  });

  it('ignores another person’s manual choice', () => {
    expect(subscribed(ANA, manual(BEN, false))).toBe(true);
  });

  it('is false for an issue the copy does not hold', () => {
    const store = new Store();
    store.batch((tx) => {
      tx.replaceConfirmed(issueRows);
      tx.setStatus('ready');
    });
    expect(selectSubscribed(new Query(store), ANA, id('ff'))).toBe(false);
  });
});
