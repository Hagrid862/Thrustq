// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCommentDraft, clearCommentDrafts, readCommentDraft, writeCommentDraft } from './comment-drafts';

const owner = { userId: 'u1', workspaceId: 'w1', issueId: 'i1' };

describe('comment drafts', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('keeps a text per person, workspace and issue', () => {
    writeCommentDraft(owner, 'first');
    writeCommentDraft({ ...owner, issueId: 'i2' }, 'second');
    writeCommentDraft({ ...owner, userId: 'u2' }, 'someone else');
    expect(readCommentDraft(owner)).toBe('first');
    expect(readCommentDraft({ ...owner, issueId: 'i2' })).toBe('second');
    expect(readCommentDraft({ ...owner, userId: 'u2' })).toBe('someone else');
    expect(readCommentDraft({ ...owner, workspaceId: 'w2' })).toBe('');
  });

  it('removes the draft for an empty text and on clear', () => {
    writeCommentDraft(owner, 'text');
    writeCommentDraft(owner, '');
    expect(window.localStorage.length).toBe(0);
    writeCommentDraft(owner, 'text');
    clearCommentDraft(owner);
    expect(readCommentDraft(owner)).toBe('');
  });

  it('clears every draft and nothing else', () => {
    window.localStorage.setItem('thrustq:workspace:acme', 'hint');
    writeCommentDraft(owner, 'a');
    writeCommentDraft({ ...owner, userId: 'u2' }, 'b');
    clearCommentDrafts();
    expect(readCommentDraft(owner)).toBe('');
    expect(readCommentDraft({ ...owner, userId: 'u2' })).toBe('');
    expect(window.localStorage.getItem('thrustq:workspace:acme')).toBe('hint');
  });

  it('works without storage: nothing is kept, nothing throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readCommentDraft(owner)).toBe('');
    expect(() => writeCommentDraft(owner, 'text')).not.toThrow();
    expect(() => clearCommentDrafts()).not.toThrow();
  });
});
