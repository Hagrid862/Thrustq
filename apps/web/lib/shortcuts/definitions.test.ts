import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ariaKeyShortcuts, defineShortcuts, type ShortcutId, shortcuts, shortcutText } from './definitions';
import { formatChord } from './keys';

describe('the shortcut table', () => {
  it('fails when a key is defined twice in one scope', () => {
    expect(() =>
      defineShortcuts({
        first: { scope: 'list', label: 'First', keys: [{ key: 'j' }] },
        second: { scope: 'list', label: 'Second', keys: [{ key: 'ArrowDown' }, { key: 'J' }] },
      }),
    ).toThrow('Duplicate shortcut in scope "list": "first" and "second".');
  });

  it('allows one key in two scopes', () => {
    expect(() =>
      defineShortcuts({
        list: { scope: 'list', label: 'Open', keys: [{ key: 'Enter' }] },
        board: { scope: 'board', label: 'Open', keys: [{ key: 'Enter' }] },
      }),
    ).not.toThrow();
  });

  it('fails for a typed character that works while typing', () => {
    expect(() =>
      defineShortcuts({ bad: { scope: 'global', label: 'Bad', keys: [{ key: 'c' }], whileTyping: true } }),
    ).toThrow('types a character');
  });

  it('has every key of the README table', () => {
    const readme = readFileSync(path.join(import.meta.dirname, '../../../../README.md'), 'utf8');
    const section = readme.split('## Keyboard shortcuts')[1]?.split('## ')[0] ?? '';
    const documented = section
      .split('\n')
      .filter((line) => line.startsWith('| `'))
      .flatMap((line) => [...(line.split('|')[1] ?? '').matchAll(/`([^`]+)`/g)].map((match) => match[1]));
    const defined = Object.values(shortcuts).flatMap(({ keys }) => keys.map((chord) => formatChord(chord, true)));
    expect(documented.length).toBeGreaterThan(14);
    expect(documented.filter((key) => !defined.includes(key as string))).toEqual([]);
  });

  it('writes hints per platform', () => {
    const ids: ShortcutId[] = ['toggle-sidebar', 'command-menu', 'issue.set-status', 'list.next'];
    expect(ids.map((id) => shortcutText(id, true))).toEqual(['⌘\\', '⌘K', 'S', 'J']);
    expect(ids.map((id) => shortcutText(id, false))).toEqual(['Ctrl \\', 'Ctrl K', 'S', 'J']);
  });

  it('lists every key in aria-keyshortcuts, and both platforms when unknown', () => {
    expect(ariaKeyShortcuts('list.next', false)).toBe('J ArrowDown');
    expect(ariaKeyShortcuts('toggle-sidebar')).toBe('Meta+\\ Control+\\');
    expect(ariaKeyShortcuts('create-issue')).toBe('C');
  });

  it("has no entry for Invite people: its only entry is the sidebar's, and the command menu doesn't list it (F2, #98)", () => {
    for (const [id, shortcut] of Object.entries(shortcuts)) {
      expect(`${id} ${shortcut.label}`).not.toMatch(/invit/i);
    }
  });
});
