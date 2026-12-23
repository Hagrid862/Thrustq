import { issueFilterClock } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { filtersFromFields } from '../filters/model';
import { hiddenByFilter, type Lift, liftedChange, liftSays, stepTarget } from './keyboard-drag';

const order = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'];

describe('stepTarget', () => {
  it('moves one column over', () => {
    expect(stepTarget(order, 'todo', 'right')).toBe('in_progress');
    expect(stepTarget(order, 'todo', 'left')).toBe('backlog');
    expect(stepTarget(order, 'in_review', 'right')).toBe('done');
  });

  it('stops at the ends of the board instead of wrapping', () => {
    expect(stepTarget(order, 'backlog', 'left')).toBe('backlog');
    expect(stepTarget(order, 'canceled', 'right')).toBe('canceled');
  });

  it('stays put when its column is no longer on the board', () => {
    expect(stepTarget(order, 'gone', 'right')).toBe('gone');
  });

  it('reaches every column from every other, so every drag has a keyboard equivalent', () => {
    for (const from of order) {
      for (const to of order) {
        let target = from;
        for (let step = 0; step < order.length; step++) {
          if (target !== to)
            target = stepTarget(order, target, order.indexOf(to) > order.indexOf(target) ? 'right' : 'left');
        }
        expect(target).toBe(to);
      }
    }
  });
});

describe('liftedChange', () => {
  const lift: Lift = { issueId: 'i1', key: 'WEB-1', target: 'in_review' };

  it('is the target column when the card would land somewhere else', () => {
    expect(liftedChange(lift, 'todo')).toBe('in_review');
  });

  it('is nothing over the column the card is in, also when a pull moved it there meanwhile', () => {
    expect(liftedChange(lift, 'in_review')).toBeNull();
  });
});

describe('hiddenByFilter', () => {
  const issue = {
    status: 'todo',
    priority: 'high',
    assignee_id: null,
    project_id: 'p1',
    creator_id: 'u1',
    due_date: null,
    cycle_id: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  } as const;
  const noLabels = () => [];

  it('is true when the filter leaves out the status the card lands in', () => {
    const filters = filtersFromFields({ status: ['todo', 'in_progress'] });
    expect(hiddenByFilter(issue, { status: 'done' }, filters, noLabels)).toBe(true);
    expect(hiddenByFilter(issue, { status: 'in_progress' }, filters, noLabels)).toBe(false);
  });

  it('judges the card by its other fields too: a status the filter allows can still hide it', () => {
    const filters = filtersFromFields({ status: ['done'], priority: ['urgent'] });
    expect(hiddenByFilter(issue, { status: 'done' }, filters, noLabels)).toBe(true);
    expect(hiddenByFilter({ ...issue, priority: 'urgent' }, { status: 'done' }, filters, noLabels)).toBe(false);
  });

  it('reads the cycle and the dates with the context of the board, so a card that stays is not called hidden', () => {
    const filters = filtersFromFields({ cycle: ['current'] });
    const inCycle = { ...issue, cycle_id: 'c1' };
    const context = {
      clock: issueFilterClock(new Date('2026-12-16T12:00:00Z'), 'UTC'),
      cycleOf: () => ({ starts_on: '2026-12-14', ends_on: '2026-12-20' }),
    };
    expect(hiddenByFilter(inCycle, { status: 'done' }, filters, noLabels, context)).toBe(false);
    // Without the context no cycle is known, which is how the check read before the cycle filter existed.
    expect(hiddenByFilter(inCycle, { status: 'done' }, filters, noLabels)).toBe(true);
  });

  it('is false without a filter, or with an empty one', () => {
    expect(hiddenByFilter(issue, { status: 'done' }, undefined, noLabels)).toBe(false);
    expect(hiddenByFilter(issue, { status: 'done' }, filtersFromFields({}), noLabels)).toBe(false);
  });

  it('says so in the announcement', () => {
    expect(liftSays.movedHidden('WEB-42', 'Done')).toBe('WEB-42 moved to Done, hidden by the filter.');
  });
});
