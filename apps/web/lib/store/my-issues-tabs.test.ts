import { describe, expect, it } from 'vitest';
import { id, rows } from '../local-db/testing';
import { ANA_TASK, KEYS, LOGIN, LOOSE, listRows, listStore, OLD_TASK } from './list-fixture';
import { type PersonTab, Query, selectIssueGroups, selectScopeIssueCount } from './query';
import { ANA, BEN, CAL } from './sidebar-fixture';
import type { Store } from './store';
import type { TableRows } from './tables';

// The "Created", "Subscribed" and "Activity" tabs of My issues (#704). Cal owns nothing in the list fixture.

const ids = (store: Store, tab: PersonTab, userId = CAL) =>
  selectIssueGroups(new Query(store), { tab, userId })
    .flatMap((group) => group.issueIds)
    .sort();

const issues = (...changes: [string, object][]) =>
  listRows.issue.map((issue) => ({ ...issue, ...changes.find(([changed]) => changed === issue.id)?.[1] }));

const comment = (issueId: string) => ({ ...rows.comment(id('c1'), issueId), author_id: CAL });
const event = (eventId: string, issueId: string, extra: object = {}) => ({
  ...rows.event(eventId, issueId),
  actor_id: CAL,
  ...extra,
});
const subscription = (rowId: string, issueId: string, subscribed: boolean) => ({
  ...rows.subscription(rowId, issueId, subscribed),
  user_id: CAL,
});

const store = (overrides: TableRows) => listStore(overrides);

describe('the tabs of My issues', () => {
  it('lists under "Created" what the person made, without the archived ones', () => {
    const built = store({
      issue: issues([LOGIN, { creator_id: CAL }], [KEYS, { creator_id: CAL, archived_at: '2026-12-01T00:00:00.000Z' }]),
    });
    expect(ids(built, 'created')).toEqual([LOGIN]);
    expect(selectScopeIssueCount(new Query(built), { tab: 'created', userId: CAL })).toBe(1);
  });

  it('lists under "Subscribed" what they made, are assigned, commented on or subscribed to', () => {
    const built = store({
      issue: issues([LOGIN, { creator_id: CAL }], [KEYS, { assignee_id: CAL }]),
      comment: [comment(ANA_TASK)],
      issue_subscription: [subscription(id('s1'), LOOSE, true)],
    });
    expect(ids(built, 'subscribed')).toEqual([LOGIN, KEYS, ANA_TASK, LOOSE].sort());
  });

  it('leaves out of "Subscribed" what they unsubscribed from, and follows the switch', () => {
    const built = store({
      issue: issues([LOGIN, { creator_id: CAL }]),
      issue_subscription: [subscription(id('s1'), LOGIN, false)],
    });
    expect(ids(built, 'subscribed')).toEqual([]);
    built.batch((tx) => tx.putConfirmed('issue_subscription', subscription(id('s1'), LOGIN, true)));
    expect(ids(built, 'subscribed')).toEqual([LOGIN]);
  });

  it('lists under "Activity" what they changed or commented on, not what happened by itself in their name', () => {
    const built = store({
      comment: [comment(ANA_TASK)],
      activity_event: [
        event(id('e1'), LOGIN),
        event(id('e2'), KEYS, { kind: 'cycle_rollover' }),
        event(id('e3'), OLD_TASK, { data: { from: 'todo', to: 'canceled', reason: 'auto' } }),
        event(id('e4'), LOOSE, { actor_id: ANA }),
        event(id('e5'), KEYS, { data: { from: 'todo', to: 'in_progress', via: 'github' } }),
      ],
    });
    expect(ids(built, 'activity')).toEqual([LOGIN, ANA_TASK].sort());
    expect(ids(built, 'activity', BEN)).toEqual([]);
  });

  it('groups them by status', () => {
    const built = store({ issue: issues([LOGIN, { creator_id: CAL }]), comment: [comment(KEYS)] });
    const groups = selectIssueGroups(new Query(built), { tab: 'subscribed', userId: CAL });
    expect(groups.filter((group) => group.issueIds.length > 0)).toEqual([
      { status: 'in_progress', issueIds: [LOGIN] },
      { status: 'todo', issueIds: [KEYS] },
    ]);
  });
});
