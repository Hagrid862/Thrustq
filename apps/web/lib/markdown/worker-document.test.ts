import { characterEntities } from 'character-entities';
import { describe, expect, it } from 'vitest';
import { entityElement } from './worker-document';

/** What the browser build of `decode-named-character-reference` does with the element it makes. */
function decode(name: string) {
  const element = entityElement();
  element.innerHTML = `&${name};`;
  return element.textContent;
}

describe('entityElement', () => {
  it('knows the character of a name', () => {
    expect(['amp', 'copy', 'semi', 'NotEqualTilde'].map(decode)).toEqual(
      ['amp', 'copy', 'semi', 'NotEqualTilde'].map((name) => characterEntities[name]),
    );
    expect(decode('copy')).toBe('©');
  });

  it('leaves what names no character', () => {
    for (const name of ['nope', 'constructor', '__proto__', '']) expect(decode(name)).toBe(`&${name};`);
  });
});
