import { describe, expect, it } from 'vitest';
import { activityEntrySchema } from './issue-api.js';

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
