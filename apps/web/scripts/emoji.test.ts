import { describe, expect, it } from 'vitest';
import { readEmojiData, renderEmojiData } from './emoji';

describe('the emoji list', () => {
  it('is the one scripts/emoji.ts writes', async () => {
    expect(await readEmojiData()).toBe(renderEmojiData());
  });
});
