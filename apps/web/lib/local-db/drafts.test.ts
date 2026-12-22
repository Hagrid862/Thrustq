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

  it('leaves a draft that is the "Use mine" text already, whole or as one of its parts', () => {
    const whole = draft({ text: 'first\n\nmine', parts: ['first', 'mine'], source: 'edited' });
    expect(foldSave(whole, { text: 'mine', over: null })).toBe(whole);
    expect(foldSave(whole, { text: 'first\n\nmine', over: null })).toBe(whole);
  });

  it('leaves a draft where the person typed on after the "Use mine" text', () => {
    const edited = draft({ text: 'mine, and more', source: 'edited' });
    expect(foldSave(edited, { text: 'mine', over: null })).toBe(edited);
  });

  it('adds a "Use mine" text that only appears inside another one, or is shorter than a refused one', () => {
    const edited = draft({ text: 'Do not ship', source: 'edited' });
    expect(foldSave(edited, { text: 'ship', over: null }).text).toBe('Do not ship\n\nship');
    const refused = draft({ text: 'ship after the review' });
    expect(foldSave(refused, { text: 'ship', over: null }).text).toBe('ship after the review\n\nship');
  });
});
