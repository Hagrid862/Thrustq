// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { matchesShortcut, type ShortcutId } from './definitions';
import { ariaChord, formatChord, speakChord } from './keys';

const apple = true;
const other = false;

function press(id: ShortcutId, isApple: boolean, init: KeyboardEventInit & { modifierAltGraph?: boolean }) {
  return matchesShortcut(new KeyboardEvent('keydown', init), id, isApple);
}

describe('letters', () => {
  it('follow the letter the layout types, in either case', () => {
    expect(press('create-issue', other, { key: 'c', code: 'KeyC' })).toBe(true);
    // Caps Lock.
    expect(press('create-issue', other, { key: 'C', code: 'KeyC' })).toBe(true);
    // Dvorak types "c" with the physical I key, and "j" with the C key.
    expect(press('create-issue', other, { key: 'c', code: 'KeyI' })).toBe(true);
    expect(press('create-issue', other, { key: 'j', code: 'KeyC' })).toBe(false);
  });

  it('fall back to the physical key on a layout without Latin letters', () => {
    expect(press('create-issue', other, { key: 'с', code: 'KeyC' })).toBe(true);
    expect(press('command-menu', other, { key: 'л', code: 'KeyK', ctrlKey: true })).toBe(true);
  });

  it('ignore Shift, Ctrl, ⌘, Alt and AltGr', () => {
    for (const modifier of ['shiftKey', 'ctrlKey', 'metaKey', 'altKey', 'modifierAltGraph']) {
      expect(press('create-issue', other, { key: 'c', code: 'KeyC', [modifier]: true })).toBe(false);
    }
    // AltGr+C on a Polish layout types "ć": a character, not "Create issue".
    expect(press('create-issue', other, { key: 'ć', code: 'KeyC', modifierAltGraph: true })).toBe(false);
  });
});

describe('⌘ on Apple platforms, Ctrl elsewhere', () => {
  it.each([
    ['command-menu', 'k'],
    ['toggle-sidebar', '\\'],
    ['submit', 'Enter'],
  ] as const)('%s takes one of the two', (id, key) => {
    expect(press(id, apple, { key, metaKey: true })).toBe(true);
    expect(press(id, apple, { key, ctrlKey: true })).toBe(false);
    expect(press(id, other, { key, ctrlKey: true })).toBe(true);
    expect(press(id, other, { key, metaKey: true })).toBe(false);
    expect(press(id, other, { key })).toBe(false);
    expect(press(id, other, { key, ctrlKey: true, metaKey: true })).toBe(false);
  });
});

describe('⌘\\ across layouts', () => {
  it('takes the backslash character', () => {
    expect(press('toggle-sidebar', other, { key: '\\', code: 'IntlBackslash', ctrlKey: true })).toBe(true);
    // German Mac: the character is Option+Shift+7.
    expect(
      press('toggle-sidebar', apple, { key: '\\', code: 'Digit7', metaKey: true, altKey: true, shiftKey: true }),
    ).toBe(true);
  });

  it('takes the key in the US backslash position, whatever it types', () => {
    // German and British layouts: Ctrl with the "#" key.
    expect(press('toggle-sidebar', other, { key: '#', code: 'Backslash', ctrlKey: true })).toBe(true);
    expect(press('toggle-sidebar', apple, { key: '#', code: 'Backslash', metaKey: true })).toBe(true);
    // Russian layout.
    expect(press('toggle-sidebar', other, { key: 'ё', code: 'Backslash', ctrlKey: true })).toBe(true);
  });

  it('does not fire when AltGr types a backslash on Windows (reported as Ctrl+Alt)', () => {
    const altGr = { key: '\\', code: 'Minus', ctrlKey: true, altKey: true };
    expect(press('toggle-sidebar', other, altGr)).toBe(false);
    expect(press('toggle-sidebar', other, { ...altGr, modifierAltGraph: true })).toBe(false);
  });

  it('leaves Shift and Alt combinations of the physical key alone', () => {
    expect(press('toggle-sidebar', other, { key: '|', code: 'Backslash', ctrlKey: true, shiftKey: true })).toBe(false);
    expect(press('toggle-sidebar', other, { key: '«', code: 'Backslash', ctrlKey: true, altKey: true })).toBe(false);
  });
});

describe('/ without a modifier', () => {
  it('is the character, however the layout types it', () => {
    expect(press('search', other, { key: '/', code: 'Slash' })).toBe(true);
    expect(press('search', other, { key: '/', code: 'Digit7', shiftKey: true })).toBe(true);
    expect(press('search', other, { key: '/', ctrlKey: true, altKey: true, modifierAltGraph: true })).toBe(true);
    expect(press('search', apple, { key: '/', altKey: true })).toBe(true);
  });

  it('is not the physical key or a ⌘ / Ctrl combination', () => {
    expect(press('search', other, { key: '-', code: 'Slash' })).toBe(false);
    expect(press('search', other, { key: '/', ctrlKey: true })).toBe(false);
    expect(press('search', apple, { key: '/', metaKey: true })).toBe(false);
  });
});

describe('named keys', () => {
  it('need exactly the modifiers given', () => {
    expect(press('list.open', other, { key: 'Enter' })).toBe(true);
    expect(press('list.open', other, { key: 'Enter', shiftKey: true })).toBe(false);
    expect(press('list.open', other, { key: 'Enter', ctrlKey: true })).toBe(false);
    expect(press('list.next', other, { key: 'ArrowDown' })).toBe(true);
    expect(press('list.next', other, { key: 'ArrowDown', altKey: true })).toBe(false);
  });
});

describe('writing a chord', () => {
  it('uses ⌘ on Apple platforms and Ctrl elsewhere, with uppercase letters', () => {
    expect(formatChord({ key: 'k', mod: true }, apple)).toBe('⌘K');
    expect(formatChord({ key: 'k', mod: true }, other)).toBe('Ctrl K');
    expect(formatChord({ key: 'Enter', shift: true }, apple)).toBe('⇧Enter');
    expect(formatChord({ key: 'Enter', shift: true }, other)).toBe('Shift Enter');
    expect(formatChord({ key: 'Escape' }, other)).toBe('Esc');
    expect(formatChord({ key: 'ArrowUp' }, other)).toBe('↑');
  });

  it('is spoken as key names', () => {
    expect(speakChord({ key: 'k', mod: true }, apple)).toBe('Command K');
    expect(speakChord({ key: '\\', mod: true }, other)).toBe('Control Backslash');
  });

  it('has the aria-keyshortcuts form', () => {
    expect(ariaChord({ key: 'k', mod: true }, apple)).toBe('Meta+K');
    expect(ariaChord({ key: ' ', shift: true }, other)).toBe('Shift+Space');
    expect(ariaChord({ key: 'ArrowDown' }, other)).toBe('ArrowDown');
  });
});
