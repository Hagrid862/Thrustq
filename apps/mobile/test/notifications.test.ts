import type { NotificationEntry, NotificationPage } from '@thrustq/shared';
import { applyChange } from '../src/api/notifications';
import { inboxRows, notificationPhrase, notificationTime, unreadLabel } from '../src/lib/notifications';

jest.mock('expo-secure-store', () => ({}));

const entry = (id: string, over: Partial<NotificationEntry> = {}): NotificationEntry => ({
  id,
  type: 'commented',
  issue: { id: 'i1', key: 'WEB-1', title: 'Login', status: 'todo' },
  actor: { id: 'u1', name: 'Ada' },
  comment_id: null,
  data: {},
  read_at: null,
  created_at: '2026-06-10T10:00:00.000Z',
  ...over,
});

describe('what a notification says', () => {
  it('names who did it, and keeps a status apart from the name', () => {
    expect(notificationPhrase(entry('a'))).toBe('Ada commented');
    expect(notificationPhrase(entry('a', { data: { parent_id: 'c1' } }))).toBe('Ada replied');
    expect(notificationPhrase(entry('a', { type: 'status_changed', data: { to: 'done' } }))).toBe('Ada · Status: Done');
    expect(notificationPhrase(entry('a', { type: 'reacted', data: { emoji: '👍' } }))).toBe('Ada reacted 👍');
  });

  it('names no one for what a job or a pull request did', () => {
    const data = { result: 'merged', number: 12 };
    expect(notificationPhrase(entry('a', { type: 'pull_request', data }))).toBe('Pull request #12 merged');
    expect(notificationPhrase(entry('a', { type: 'due_soon', data: { overdue: true } }))).toBe('Overdue');
  });

  it('does not name the owner for what someone on GitHub did', () => {
    expect(notificationPhrase(entry('a', { data: { via: 'github' } }))).toBe('GitHub commented');
  });

  it('keeps someone who left as a former member', () => {
    expect(notificationPhrase(entry('a', { actor: { id: 'u2', name: null } }))).toBe('Former member commented');
  });

  it('writes the time short', () => {
    const now = new Date('2026-06-10T13:00:00.000Z');
    expect(notificationTime('2026-06-10T10:00:00.000Z', now)).toBe('3h');
    expect(notificationTime('2026-06-10T12:59:40.000Z', now)).toBe('now');
  });
});

describe('the rows of the Inbox', () => {
  it('go newest first under their days, whether read or not', () => {
    const now = new Date(2026, 5, 10, 15);
    const at = (day: number) => new Date(2026, 5, day, 12).toISOString();
    const rows = inboxRows(
      [
        entry('old-unread', { created_at: at(1) }),
        entry('new-read', { created_at: at(10), read_at: at(10) }),
        entry('yesterday', { created_at: at(9) }),
      ],
      now,
    );
    expect(rows.map((row) => row.key)).toEqual([
      'group:Today',
      'new-read',
      'group:Yesterday',
      'yesterday',
      'group:Older',
      'old-unread',
    ]);
  });

  it('counts the unread ones, and says when there may be more', () => {
    const page = (items: NotificationEntry[], next_cursor: string | null): NotificationPage => ({ items, next_cursor });
    expect(unreadLabel(undefined)).toBeNull();
    expect(unreadLabel([page([entry('a'), entry('b', { read_at: '2026-06-10T11:00:00.000Z' })], 'more')])).toBe('1');
    expect(unreadLabel([page([entry('a'), entry('b')], 'more')])).toBe('2+');
  });
});

describe('a change before the server answers', () => {
  const pages = {
    pages: [{ items: [entry('a'), entry('b')], next_cursor: null } as NotificationPage],
    pageParams: [''],
  };
  const states = (result: typeof pages) => result.pages[0]?.items.map((item) => [item.id, item.read_at !== null]);

  it('marks one or all, and takes an archived one out of the list', () => {
    expect(states(applyChange(pages, { kind: 'read', id: 'a' }))).toEqual([
      ['a', true],
      ['b', false],
    ]);
    expect(states(applyChange(pages, { kind: 'read-all' }))).toEqual([
      ['a', true],
      ['b', true],
    ]);
    expect(states(applyChange(pages, { kind: 'archive', id: 'a' }))).toEqual([['b', false]]);
  });
});
