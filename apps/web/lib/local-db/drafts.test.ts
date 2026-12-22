import { describe, expect, it } from 'vitest';
import { foldSave, mergeIntoDraft } from './drafts';
import type { DescriptionDraft } from './schema';

const draft = (fields: Partial<DescriptionDraft>): DescriptionDraft => ({
  issue_id: 'issue',
  text: 'mine',
  base_version: 0,
  server_version: 1,
  source: 'rejected',
  updated_at: '2026-01-01T00:00:00.000Z',
  ...fields,
});

describe('folding a text into a draft', () => {
  it('keeps what a tab of an older build typed, which left the parts of the draft as they were', () => {
    const stale = draft({ text: 'first\n\nsecond, edited by the old tab', parts: ['first', 'second'] });
    expect(mergeIntoDraft(stale, 'second and more', 'second').text).toBe(
      'first\n\nsecond, edited by the old tab\n\nsecond and more',
    );
  });

  it('adds "Use mine" to a draft the person has edited since', () => {
    const edited = draft({ text: 'written since', source: 'edited' });
    expect(foldSave(edited, { text: 'mine', over: null }).text).toBe('written since\n\nmine');
  });

  it('leaves a draft that holds the "Use mine" text already', () => {
    const edited = draft({ text: 'mine, and more', source: 'edited' });
    expect(foldSave(edited, { text: 'mine', over: null })).toBe(edited);
  });
});
