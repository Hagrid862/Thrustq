import { characterEntities } from 'character-entities';

// The parser decodes `&copy;` and its like with `decode-named-character-reference`, whose build for browsers asks an
// element of the page for the character. A worker has no page, so this gives it the one thing that build uses: an
// element that knows the names. (The other build would put the table of names into the page's own code too.)

/** An element for `decode-named-character-reference`: set to `&name;`, its text is the character, if there is one. */
export function entityElement() {
  let text = '';
  return {
    set innerHTML(reference: string) {
      const name = reference.slice(1, -1);
      text = Object.hasOwn(characterEntities, name) ? (characterEntities[name] as string) : reference;
    },
    get textContent() {
      return text;
    },
  };
}

if (typeof document === 'undefined') Object.assign(globalThis, { document: { createElement: entityElement } });
