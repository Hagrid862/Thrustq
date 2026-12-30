import { describe, expect, it } from 'vitest';
import { activityEntrySchema, issueRefSchema, TRASH_PURGE_MAX, trashPurgeBodySchema } from './issue-api.js';

describe('activityEntrySchema', () => {
  it('reads an entry of an API without `rollover`, so a newer MCP server still works with it', () => {
    const entry = activityEntrySchema.parse({
      id: '0193f400-0000-7000-8000-000000000001',
      kind: 'issue_created',
      actor: { id: '0193f400-0000-7000-8000-000000000002', name: 'Ada' },
      data: {},
      comment_id: null,
      moved: null,
      created_at: '2026-12-14T09:00:00.000Z',
    });
    expect(entry.rollover).toBeNull();
  });
});

describe('trashPurgeBodySchema', () => {
  it('takes as many issues as one request may name, and no more', () => {
    const ids = Array.from(
      { length: TRASH_PURGE_MAX + 1 },
      (_, index) => `0193f400-0000-7000-8000-${String(index).padStart(12, '0')}`,
    );
    expect(trashPurgeBodySchema.safeParse({ issue_ids: ids.slice(0, TRASH_PURGE_MAX) }).success).toBe(true);
    expect(trashPurgeBodySchema.safeParse({ issue_ids: ids }).success).toBe(false);
  });
});

describe('issueRefSchema', () => {
  it('takes an id or a key, and no step of a path', () => {
    for (const ref of ['WEB-42', '0193f400-0000-7000-8000-000000000001']) {
      expect(issueRefSchema.safeParse(ref).success).toBe(true);
    }
    for (const ref of ['', '.', '..']) expect(issueRefSchema.safeParse(ref).success).toBe(false);
  });
});
