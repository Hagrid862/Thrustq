import { describe, expect, it } from 'vitest';
import { groupCollapseSchema, isGroupCollapsed, setGroupCollapsed, setGroupCollapsedSchema } from './group-collapse.js';
import { issueStatusSchema } from './issue-status.js';

describe('group collapse', () => {
  it('starts with only the closed groups collapsed', () => {
    expect(issueStatusSchema.options.filter((status) => isGroupCollapsed({}, status))).toEqual([
      'done',
      'canceled',
      'duplicate',
    ]);
  });

  it('keeps the choice, also when it differs from the default', () => {
    const opened = setGroupCollapsed({}, { status: 'done', collapsed: false });
    expect(isGroupCollapsed(opened, 'done')).toBe(false);
    expect(isGroupCollapsed(opened, 'canceled')).toBe(true);
  });

  it('merges changes to different groups, and the later one wins for the same group', () => {
    const changes = [
      { status: 'todo', collapsed: true },
      { status: 'backlog', collapsed: true },
      { status: 'todo', collapsed: false },
    ] as const;
    expect(changes.reduce(setGroupCollapsed, {})).toEqual({ todo: false, backlog: true });
  });

  it('accepts a partial saved state and rejects unknown statuses', () => {
    expect(groupCollapseSchema.parse({ done: false })).toEqual({ done: false });
    expect(groupCollapseSchema.safeParse({ blocked: true }).success).toBe(false);
    expect(setGroupCollapsedSchema.safeParse({ status: 'blocked', collapsed: true }).success).toBe(false);
    expect(setGroupCollapsedSchema.safeParse({ status: 'done', collapsed: true, userId: 'someone' }).success).toBe(
      false,
    );
  });
});
