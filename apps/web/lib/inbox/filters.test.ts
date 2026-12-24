import { describe, expect, it } from 'vitest';
import { id } from '../local-db/testing';
import { selectInboxFilterOptions, selectInboxIds } from '../store/inbox';
import { Query } from '../store/query';
import { type InboxFilters, isInboxFiltering, NO_INBOX_FILTERS, parseInboxFilters, toggleInboxValue } from './filters';
import { ANA, BEN, inboxStore, KEYS, LOGIN, N1, N2, N3, notification } from './inbox-fixture';

const NOW = '2026-12-20T12:00:00.000Z';
const ids = (filters: Partial<InboxFilters>, store = inboxStore()) =>
  selectInboxIds(new Query(store), BEN, NOW, { ...NO_INBOX_FILTERS, ...filters });

describe('the Inbox filters (#704)', () => {
  it('narrows by type', () => {
    expect(ids({ type: ['assigned', 'commented'] })).toEqual([N2, N1]);
  });

  it('narrows by person, and a reminder is from no one', () => {
    const store = inboxStore({
      notification: [notification(N1, LOGIN), notification(N2, KEYS, { type: 'reminder', actor_id: ANA })],
    });
    expect(ids({ from: [ANA] }, store)).toEqual([N1]);
    expect(ids({ from: [BEN] }, store)).toEqual([]);
  });

  it('narrows by project and by team, by name in the menu', () => {
    const options = selectInboxFilterOptions(new Query(inboxStore()), BEN);
    expect(options.from.map((entry) => entry.id)).toEqual([ANA]);
    const web = options.project.find((entry) => entry.name !== 'Security');
    expect(ids({ project: [web?.id as string] })).toEqual([N3, N1]);
    expect(ids({ team: [options.team[0]?.id as string] })).toEqual([N3, N2, N1]);
    expect(ids({ team: [id('99')] })).toEqual([]);
  });

  it('keeps only the unread ones', () => {
    expect(ids({ unreadOnly: true })).toEqual([N2, N1]);
  });

  it('adds the snoozed ones when asked', () => {
    const store = inboxStore({
      notification: [notification(N1, LOGIN, { snoozed_until: '2027-01-01T09:00:00.000Z' })],
    });
    expect(ids({}, store)).toEqual([]);
    expect(ids({ showSnoozed: true }, store)).toEqual([N1]);
  });

  it('reads what was stored, and no filters from anything else', () => {
    const filters = toggleInboxValue(NO_INBOX_FILTERS, 'type', 'mentioned');
    expect(isInboxFiltering(filters)).toBe(true);
    expect(parseInboxFilters(JSON.stringify(filters))).toEqual(filters);
    expect(toggleInboxValue(filters, 'type', 'mentioned')).toEqual(NO_INBOX_FILTERS);
    for (const text of [null, 'x', '1', 'null']) expect(parseInboxFilters(text)).toEqual(NO_INBOX_FILTERS);
    expect(parseInboxFilters('{"type":["nope"],"from":"a","unreadOnly":1}')).toEqual(NO_INBOX_FILTERS);
  });
});
