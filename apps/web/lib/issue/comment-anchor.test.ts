import { describe, expect, it } from 'vitest';
import { commentHash, commentInHash, quoteOf } from './comment-anchor';

const ID = '01939000-0000-7000-8000-0000000000e1';

describe('the address of a comment', () => {
  it('is read back from the hash, and nothing else is', () => {
    expect(commentInHash(commentHash(ID))).toBe(ID);
    for (const hash of ['', '#', '#comment-', '#comment-nope', `#issue-${ID}`, `#comment-${ID}-more`]) {
      expect(commentInHash(hash), hash).toBeNull();
    }
  });
});

describe('quote reply', () => {
  it('quotes every line, empty ones included', () => {
    expect(quoteOf('First.\n\nSecond.\n')).toBe('> First.\n>\n> Second.\n\n');
  });

  it('turns a mention into its name, so that nobody is told again', () => {
    expect(quoteOf(`Ask [@Ana Kowalska](mention:${ID}) and [@Ben](mention:${ID}).`)).toBe(
      '> Ask @Ana Kowalska and @Ben.\n\n',
    );
  });
});
