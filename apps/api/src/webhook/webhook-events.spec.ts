import { activityEventKindSchema } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { changedFieldOf, eventOfKind } from './webhook-events.js';

describe('webhook events from Activity kinds', () => {
  it.each([
    ['issue_created', 'issue.created'],
    ['moved', 'issue.moved'],
    ['comment_created', 'comment.created'],
    ['comment_edited', 'comment.updated'],
    ['comment_deleted', 'comment.deleted'],
    ['title_changed', 'issue.updated'],
    ['description_changed', 'issue.updated'],
    ['status_changed', 'issue.updated'],
    ['priority_changed', 'issue.updated'],
    ['assignee_changed', 'issue.updated'],
    ['label_added', 'issue.updated'],
    ['label_removed', 'issue.updated'],
    ['due_date_changed', 'issue.updated'],
    ['parent_changed', 'issue.updated'],
    ['cycle_changed', 'issue.updated'],
    ['cycle_rollover', 'issue.updated'],
    ['archived', 'issue.updated'],
    ['unarchived', 'issue.updated'],
    ['restored', 'issue.updated'],
    ['deleted', 'issue.deleted'],
    ['relation_added', null],
    ['relation_removed', null],
  ] as const)('%s is %s', (kind, event) => {
    expect(eventOfKind(kind)).toBe(event);
  });

  it('says what every issue.updated kind changed, and nothing for the others', () => {
    for (const kind of activityEventKindSchema.options) {
      const field = changedFieldOf(kind, {});
      expect(field !== null).toBe(eventOfKind(kind) === 'issue.updated');
    }
  });

  it('reads the fields from the entry and keeps only plain values', () => {
    expect(changedFieldOf('status_changed', { from: 'todo', to: 'done' })).toEqual({
      field: 'status',
      from: 'todo',
      to: 'done',
    });
    // A team's status has its id, and its name where the team's says more than the category's (#810).
    expect(
      changedFieldOf('status_changed', {
        from: 'in_review',
        to: 'in_review',
        from_id: 's1',
        to_id: 's2',
        to_name: 'QA',
      }),
    ).toEqual({
      field: 'status',
      from: 'in_review',
      to: 'in_review',
      from_status_id: 's1',
      from_status_name: 'In Review',
      to_status_id: 's2',
      to_status_name: 'QA',
    });
    // No id, no name: an entry from before the ids, or one whose team the issue left.
    expect(changedFieldOf('status_changed', { from: 'todo', to: 'done', to_name: 'Shipped' })).toEqual({
      field: 'status',
      from: 'todo',
      to: 'done',
    });
    expect(changedFieldOf('assignee_changed', { from: 'a', to: null, reason: 'lost_access' })).toEqual({
      field: 'assignee',
      from: 'a',
      to: null,
      reason: 'lost_access',
    });
    expect(changedFieldOf('label_added', { label_id: 'l1' })).toEqual({ field: 'labels', added: 'l1' });
    expect(changedFieldOf('label_removed', { label_id: 'l1' })).toEqual({ field: 'labels', removed: 'l1' });
    expect(changedFieldOf('description_changed', { version: 4 })).toEqual({ field: 'description', version: 4 });
    expect(changedFieldOf('cycle_rollover', { from: 'c1', to: 'c2' })).toMatchObject({
      field: 'cycle',
      reason: 'rollover',
    });
    expect(changedFieldOf('title_changed', { from: { nested: 1 }, to: ['x'] })).toEqual({
      field: 'title',
      from: null,
      to: null,
    });
  });
});
