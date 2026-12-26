import { DEFAULT_DISPLAY_OPTIONS, type DisplayOptions, type SyncRow } from '@thrustq/shared';
import { describe, expect, it, vi } from 'vitest';
import { columnKeyIn, dropChange, movePatch, sendMove } from '../board/drag';
import { type DisplayGroupsInput, groupDefaults, selectDisplayGroups, selectGroupName } from '../display/groups';
import { notificationWhat } from '../inbox/describe';
import { statusRequests } from '../issue/bulk';
import { createArgs, emptyDraft } from '../issue/create-issue';
import { duplicateArgs } from '../issue/lifecycle';
import { BEN, id, rows, TEAM, WEB } from '../local-db/testing';
import { issueRows } from '../store/issue-fixture';
import { Query } from '../store/query';
import { Store } from '../store/store';
import { selectCommonTeamStatuses, selectStatusName } from './team-statuses';
import { QA, statusIdOf, teamStatuses } from './testing';

const issue = (n: number, overrides: Partial<SyncRow<'issue'>>): SyncRow<'issue'> => ({
  ...rows.issue(id(`2${n}`), WEB, n),
  ...overrides,
});

const inReview = issue(1, { status: 'in_review', status_id: statusIdOf('in_review'), assignee_id: BEN });
const inQa = issue(2, { status: 'in_review', status_id: QA, assignee_id: BEN });
const todo = issue(3, { status: 'todo', status_id: statusIdOf('todo') });

function makeStore(statuses = teamStatuses) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, issue: [inReview, inQa, todo], team_status: statuses });
    tx.setStatus('ready');
  });
  return store;
}

const groups = (options: Partial<DisplayOptions> = {}, input: Partial<DisplayGroupsInput> = {}) =>
  selectDisplayGroups(new Query(makeStore()), {
    scope: { teamId: TEAM },
    options: { ...DEFAULT_DISPLAY_OPTIONS, ...options },
    layout: 'board',
    userId: BEN,
    filtered: false,
    ...input,
  });

const column = (value: string) => {
  const found = groups().find((group) => group.value === value);
  if (!found) throw new Error(`no column ${value}`);
  return found;
};

describe('grouping by a team’s statuses (#714)', () => {
  it('gives every status a column, the first of a category under the category’s key', () => {
    expect(groups().map((group) => group.value)).toEqual([
      'backlog',
      'todo',
      'in_progress',
      'in_review',
      QA,
      'done',
      'canceled',
    ]);
    expect(column('in_review')).toMatchObject({
      key: 'status:in_review',
      status: { category: 'in_review', id: statusIdOf('in_review') },
      issueIds: [inReview.id],
    });
    expect(column(QA)).toMatchObject({ key: `status:${QA}`, issueIds: [inQa.id] });
    const query = new Query(makeStore());
    expect(selectGroupName(query, column(QA))).toBe('QA');
    expect(groupDefaults(column(QA))).toEqual({ status: 'in_review', statusId: QA });
  });

  it('keeps the category’s key with its oldest status when the team reorders', () => {
    const reordered = teamStatuses.map((status) => {
      if (status.id === QA) return { ...status, position: 0, created_at: '2026-12-09T09:00:00.000Z' };
      return status.id === statusIdOf('in_review') ? { ...status, position: 1 } : status;
    });
    const found = selectDisplayGroups(new Query(makeStore(reordered)), {
      scope: { teamId: TEAM },
      options: DEFAULT_DISPLAY_OPTIONS,
      layout: 'board',
      userId: BEN,
      filtered: false,
    });
    expect(found.filter((group) => group.status?.category === 'in_review').map((group) => group.key)).toEqual([
      `status:${QA}`,
      'status:in_review',
    ]);
  });

  it('keeps the categories where the page has no one team', () => {
    const mine = groups({}, { scope: { assigneeId: BEN } });
    expect(mine.find((group) => group.value === 'in_review')?.issueIds).toHaveLength(2);
    expect(mine.some((group) => group.status !== undefined)).toBe(false);
  });

  it('moves a card to a status of the team', () => {
    const to = column(QA);
    expect(movePatch(to)).toEqual({ status: 'in_review', status_id: QA });
    const mutate = vi.fn();
    sendMove(mutate, inReview.id, to);
    expect(mutate).toHaveBeenCalledWith('issue.set_status', {
      issue_id: inReview.id,
      status: 'in_review',
      status_id: QA,
    });
    const source = { data: { ...column('in_review'), issueId: inReview.id, key: 'WEB-1', name: 'In Review' } };
    expect(dropChange({ canceled: false, source, target: { data: { ...to, name: 'QA' } } })).toEqual({
      issueId: inReview.id,
      to: { grouping: 'status', value: QA, status: { category: 'in_review', id: QA } },
    });
    expect(columnKeyIn(groups(), inQa, 'status')).toBe(`status:${QA}`);
  });
});

describe('a team’s statuses elsewhere (#714)', () => {
  it('names an issue’s status, falling back to the category', () => {
    expect(selectStatusName(new Query(makeStore()), inQa)).toBe('QA');
    expect(selectStatusName(new Query(makeStore([])), inQa)).toBe('In Review');
    // A status_id of another category is stale: the category's first status stands.
    expect(selectStatusName(new Query(makeStore()), { ...inQa, status: 'todo' })).toBe('Todo');
  });

  it('offers the statuses only when the issues are of one team', () => {
    const query = new Query(makeStore());
    expect(selectCommonTeamStatuses(query, [inReview, inQa])).toHaveLength(teamStatuses.length);
    expect(selectCommonTeamStatuses(query, [inReview, { project_id: id('unknown') }])).toEqual([]);
  });

  it('sends a bulk change to the issues not yet on the status', () => {
    expect(statusRequests([inReview, inQa], 'in_review', QA)).toEqual([
      {
        issueId: inReview.id,
        request: { name: 'issue.set_status', args: { issue_id: inReview.id, status: 'in_review', status_id: QA } },
      },
    ]);
  });

  it('creates an issue on the picked status', () => {
    expect(createArgs({ ...emptyDraft(WEB, 'in_review'), title: 'New', statusId: QA }, id('99'))).toMatchObject({
      status: 'in_review',
      status_id: QA,
    });
  });

  it('duplicates an issue on the status it has', () => {
    const [copy] =
      duplicateArgs(new Query(makeStore()), inQa.id, { withSubIssues: false, newId: () => id('99') }) ?? [];
    expect(copy).toMatchObject({ status: 'in_review', status_id: QA });
  });

  it('says the team’s name in a notification', () => {
    expect(notificationWhat({ type: 'status_changed', data: { to: 'in_review', to_name: 'QA' } })).toBe(
      'set status to QA',
    );
  });
});
