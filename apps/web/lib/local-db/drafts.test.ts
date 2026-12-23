import { describe, expect, it } from 'vitest';
import { foldSave, grownFrom, mergeIntoDraft } from './drafts';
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
  it('keeps a paragraph someone else wrote, which the draft never had, when a later save folds in', () => {
    const read = 'first\n\nsecond, from one tab\n\nthird, by a colleague';
    const held = draft({ text: 'first\n\nsecond, from one tab' });
    const folded = foldSave(held, { text: `${read}\n\ntyped in another tab`, over: read, baseVersion: 2 });
    expect(folded.text).toContain('third, by a colleague');
    expect(folded.text).toContain('typed in another tab');
    // The same through the field: typed on a text read before the draft was there.
    expect(mergeIntoDraft(held, `${read}\n\ntyped here`, read).text).toContain('third, by a colleague');
  });

  it('keeps what a tab of an older build typed, which left the parts of the draft as they were', () => {
    const stale = draft({ text: 'first\n\nsecond, edited by the old tab', parts: ['first', 'second'] });
    expect(mergeIntoDraft(stale, 'second and more', 'second').text).toBe(
      'first\n\nsecond, edited by the old tab\n\nsecond and more',
    );
  });

  it('adds "Use mine" to a draft the person has edited since', () => {
    const edited = draft({ text: 'written since', source: 'edited' });
    expect(foldSave(edited, { text: 'mine', over: null, baseVersion: 1 }).text).toBe('written since\n\nmine');
  });

  it('leaves a draft that is the "Use mine" text already, whole or as one of its parts', () => {
    const whole = draft({ text: 'first\n\nmine', parts: ['first', 'mine'], source: 'edited' });
    expect(foldSave(whole, { text: 'mine', over: null, baseVersion: 1 })).toBe(whole);
    expect(foldSave(whole, { text: 'first\n\nmine', over: null, baseVersion: 1 })).toBe(whole);
  });

  it('leaves a draft where the person typed on at the end of the "Use mine" text', () => {
    const first = grownFrom(draft({ text: 'mine' }), 'mine, and', 'mine');
    const grew_from = grownFrom(draft({ text: 'mine, and', grew_from: first }), 'mine, and more', 'mine, and');
    const edited = draft({ text: 'mine, and more', grew_from, source: 'edited' });
    expect(foldSave(edited, { text: 'mine', over: null, baseVersion: 1 })).toBe(edited);
  });

  it('forgets a beginning that was changed since', () => {
    expect(grownFrom(draft({ text: 'mine, and more', grew_from: [4] }), 'Mine, and more', 'mine, and more')).toEqual(
      [],
    );
  });

  it('adds a "Use mine" text whose end was cut beside the longer one', () => {
    const edited = draft({ text: 'mine, and more', source: 'edited' });
    expect(foldSave(edited, { text: 'mine', over: null, baseVersion: 1 }).text).toBe('mine, and more\n\nmine');
  });

  it('replaces the parts a text was typed on, also when another was folded in after them', () => {
    const grown = draft({ text: 'one\n\ntwo\n\nthree', parts: ['one', 'two', 'three'] });
    expect(mergeIntoDraft(grown, 'one', 'one\n\ntwo')).toMatchObject({ text: 'one\n\nthree', parts: ['one', 'three'] });
    expect(mergeIntoDraft(grown, 'one\n\ntwo, edited', 'one\n\ntwo').text).toBe('one\n\ntwo, edited\n\nthree');
  });

  it('merges by paragraph when a part of what was typed on has been replaced', () => {
    const moved = draft({ text: 'one, longer\n\ntwo', parts: ['one, longer', 'two'] });
    expect(mergeIntoDraft(moved, 'one', 'one\n\ntwo').text).toBe('one, longer');
  });

  it('keeps both texts of a save from another stay that recorded nothing, and replaces with a later one', () => {
    const refused = draft({ text: 'first stay', base_version: 3 });
    expect(foldSave(refused, { text: 'second stay', baseVersion: 3 }).text).toBe('first stay\n\nsecond stay');
    expect(foldSave(refused, { text: 'typed further', baseVersion: 4 }).text).toBe('typed further');
    const edited = draft({ text: 'written since', source: 'edited', base_version: 3 });
    expect(foldSave(edited, { text: 'from another tab', baseVersion: 3 }).text).toBe(
      'written since\n\nfrom another tab',
    );
  });

  it('adds a "Use mine" text that only appears inside another one, or is shorter than a refused one', () => {
    const edited = draft({ text: 'Do not ship', source: 'edited' });
    expect(foldSave(edited, { text: 'ship', over: null, baseVersion: 1 }).text).toBe('Do not ship\n\nship');
    const refused = draft({ text: 'ship after the review' });
    expect(foldSave(refused, { text: 'ship', over: null, baseVersion: 1 }).text).toBe('ship after the review\n\nship');
  });
});
