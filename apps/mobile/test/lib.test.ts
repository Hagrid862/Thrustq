import type { Issue, IssueSummary, TeamStatusRef } from '@thrustq/shared';
import { createBody, draftOf, emptyDraft, updateBody } from '../src/features/issue/draft';
import { formatAgo, formatDay, initialsOf, isOverdue, parseDay, toDay } from '../src/lib/format';
import { groupByStatus } from '../src/lib/group-issues';
import { statusBody, statusChoices } from '../src/lib/issue-meta';
import { queryString } from '../src/lib/query-string';

// The icons and components the choices draw are not needed by the functions under test.
jest.mock('../src/features/issue/choices', () => ({ UNASSIGNED: 'none' }));

const summary = (id: string, status: IssueSummary['status']) => ({ id, status }) as IssueSummary;

describe('queryString', () => {
  it('encodes values and leaves out the empty ones', () => {
    expect(queryString({ q: 'a b&c', cursor: '', limit: 50, team: undefined, none: null })).toBe(
      '?q=a%20b%26c&limit=50',
    );
    expect(queryString({})).toBe('');
  });
});

describe('groupByStatus', () => {
  it('puts work in progress first, keeps the order inside a group and lists an issue once', () => {
    const rows = groupByStatus([
      summary('a', 'done'),
      summary('b', 'todo'),
      summary('c', 'in_progress'),
      summary('d', 'todo'),
      summary('b', 'todo'),
    ]);
    expect(rows.map((row) => (row.type === 'header' ? `${row.title} (${row.count})` : row.key))).toEqual([
      'In Progress (1)',
      'c',
      'Todo (2)',
      'b',
      'd',
      'Done (1)',
      'a',
    ]);
  });
});

describe('statuses', () => {
  const own: TeamStatusRef[] = [
    { id: 's1', team_id: 't1', category: 'todo', name: 'Ready', color: null },
    { id: 's2', team_id: 't2', category: 'todo', name: 'Other team', color: null },
  ];

  it('offers the team’s own statuses in place of their category', () => {
    const choices = statusChoices('t1', own);
    expect(choices.map((choice) => choice.label)).toEqual([
      'Backlog',
      'Ready',
      'In Progress',
      'In Review',
      'Done',
      'Canceled',
    ]);
    expect(choices[1]).toEqual({ value: 's1', label: 'Ready', status: 'todo' });
  });

  it('sends a category as status and a team status as status_id', () => {
    expect(statusBody('in_review')).toEqual({ status: 'in_review' });
    expect(statusBody('s1')).toEqual({ status_id: 's1' });
  });
});

describe('dates', () => {
  const now = new Date(2026, 11, 14, 12, 0);

  it('reads a due date as a day of the calendar', () => {
    expect(toDay(parseDay('2026-12-01'))).toBe('2026-12-01');
    expect(formatDay('2026-12-14', now)).toBe('14 Dec');
    expect(formatDay('2027-01-02', now)).toBe('2 Jan 2027');
    expect(isOverdue('2026-12-13', now)).toBe(true);
    expect(isOverdue('2026-12-14', now)).toBe(false);
  });

  it('says how long ago', () => {
    const ago = (minutes: number) => formatAgo(new Date(now.getTime() - minutes * 60_000).toISOString(), now);
    expect([ago(0), ago(5), ago(180), ago(60 * 24 * 2), ago(60 * 24 * 30)]).toEqual([
      'just now',
      '5 min ago',
      '3 h ago',
      '2 d ago',
      '14 Nov',
    ]);
  });

  it('takes initials from the first and last word', () => {
    expect([initialsOf('Ada Lovelace'), initialsOf('ada'), initialsOf(null)]).toEqual(['AL', 'A', '?']);
  });
});

describe('the issue form', () => {
  const issue = {
    title: 'Old title',
    description: 'Old text',
    description_version: 3,
    project: { id: 'p1' },
    status: 'todo',
    status_id: null,
    priority: 'low',
    assignee: { id: 'u1', name: 'Ada' },
    due_date: '2026-12-20',
  } as unknown as Issue;

  it('creates with what was filled in, and no empty fields', () => {
    expect(createBody({ ...emptyDraft('p1'), title: '  New  ' }, 'p1')).toEqual({
      title: 'New',
      project_id: 'p1',
      status: 'todo',
      priority: 'none',
    });
  });

  it('sends only what an edit changed', () => {
    const before = draftOf(issue);
    expect(updateBody(before, { ...before }, 3)).toBeNull();
    expect(updateBody(before, { ...before, priority: 'high', assignee: 'none', dueDate: null }, 3)).toEqual({
      priority: 'high',
      assignee_id: null,
      due_date: null,
    });
  });

  it('writes a description against the version the form opened with', () => {
    const before = draftOf(issue);
    expect(updateBody(before, { ...before, description: 'New text', title: 'New title' }, 3)).toEqual({
      title: 'New title',
      description: 'New text',
      description_version: 3,
    });
  });
});
