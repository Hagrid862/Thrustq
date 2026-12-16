import { describe, expect, it } from 'vitest';
import { filtersFromFields } from '../filters/model';
import { hiddenByFilter, type Lift, liftedChange, liftSays, stepTarget } from './keyboard-drag';

describe('stepTarget', () => {
  it('moves one status over in workflow order', () => {
    expect(stepTarget('todo', 'right')).toBe('in_progress');
    expect(stepTarget('todo', 'left')).toBe('backlog');
    expect(stepTarget('in_review', 'right')).toBe('done');
  });

  it('stops at the ends of the board instead of wrapping', () => {
    expect(stepTarget('backlog', 'left')).toBe('backlog');
    expect(stepTarget('canceled', 'right')).toBe('canceled');
  });

  it('reaches every status from every other, so every drag has a keyboard equivalent', () => {
    const order = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'] as const;
    for (const from of order) {
      for (const to of order) {
        let target: (typeof order)[number] = from;
        for (let step = 0; step < order.length; step++) {
          if (target !== to) target = stepTarget(target, order.indexOf(to) > order.indexOf(target) ? 'right' : 'left');
        }
        expect(target).toBe(to);
      }
    }
  });
});

describe('liftedChange', () => {
  const lift: Lift = { issueId: 'i1', key: 'WEB-1', target: 'in_review' };

  it('is the target status when the card would land somewhere else', () => {
    expect(liftedChange(lift, 'todo')).toBe('in_review');
  });

  it('is nothing over the status the card has now, also when a pull moved it there meanwhile', () => {
    expect(liftedChange(lift, 'in_review')).toBeNull();
  });
});

describe('hiddenByFilter', () => {
  const issue = { status: 'todo', priority: 'high', assignee_id: null, project_id: 'p1' } as const;
  const noLabels = () => [];

  it('is true when the filter leaves out the status the card lands in', () => {
    const filters = filtersFromFields({ status: ['todo', 'in_progress'] });
    expect(hiddenByFilter(issue, 'done', filters, noLabels)).toBe(true);
    expect(hiddenByFilter(issue, 'in_progress', filters, noLabels)).toBe(false);
  });

  it('judges the card by its other fields too: a status the filter allows can still hide it', () => {
    const filters = filtersFromFields({ status: ['done'], priority: ['urgent'] });
    expect(hiddenByFilter(issue, 'done', filters, noLabels)).toBe(true);
    expect(hiddenByFilter({ ...issue, priority: 'urgent' }, 'done', filters, noLabels)).toBe(false);
  });

  it('is false without a filter, or with an empty one', () => {
    expect(hiddenByFilter(issue, 'done', undefined, noLabels)).toBe(false);
    expect(hiddenByFilter(issue, 'done', filtersFromFields({}), noLabels)).toBe(false);
  });

  it('says so in the announcement', () => {
    expect(liftSays.movedHidden('WEB-42', 'Done')).toBe('WEB-42 moved to Done, hidden by the filter.');
  });
});
