import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ariaKeyShortcuts, defineShortcuts, type ShortcutId, shortcuts, shortcutText } from './definitions';
import { shortcutRows, shortcutTableMarkdown } from './table';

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

  it('has the README table the registry generates', () => {
    const file = path.join(import.meta.dirname, '../../../../README.md');
    const readme = readFileSync(file, 'utf8');
    const heading = '## Keyboard shortcuts';
    const start = readme.indexOf(heading);
    expect(start, 'README has no "Keyboard shortcuts" section').toBeGreaterThan(-1);
    const end = readme.indexOf('\n## ', start + heading.length);
    const section = readme.slice(start, end === -1 ? undefined : end);
    const tableLines = section.split('\n').filter((line) => line.startsWith('|'));
    const expected = shortcutTableMarkdown();

    if (process.env.UPDATE_SHORTCUT_README) {
      writeFileSync(file, readme.replace(tableLines.join('\n'), expected));
      return;
    }

    // Cells are compared trimmed, so padding by hand does not matter; keys, words and scopes do.
    const cells = (lines: readonly string[]) =>
      lines.map((line) =>
        line
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim()),
      );
    expect(
      cells(tableLines),
      `The README table differs from the registry (lib/shortcuts/definitions.ts). Run\n  UPDATE_SHORTCUT_README=1 pnpm --filter @thrustq/web exec vitest run lib/shortcuts/definitions\nto rewrite it, or replace it with:\n\n${expected}\n`,
    ).toEqual(cells(expected.split('\n')));
  });

  it('generates a row for every shortcut of the registry, with every one of its keys', () => {
    const rows = shortcutRows();
    expect(rows).toHaveLength(Object.keys(shortcuts).length);
    // An entry with two keys shows both.
    expect(rows.find(([, action, scope]) => action === 'Move down' && scope === 'In a list')?.[0]).toBe('`J` / `↓`');
    // The default keys of the issue: C S P A L I, J K, Enter, Esc, ⌘Enter, Tab, ⌘\ and the board arrows.
    const keys = new Set(rows.flatMap(([cell]) => [...(cell ?? '').matchAll(/`([^`]+)`/g)].map((match) => match[1])));
    for (const key of [
      'C',
      'S',
      'P',
      'A',
      'L',
      'I',
      'J',
      'K',
      'Enter',
      'Esc',
      '⌘Enter',
      'Tab',
      '⌘\\',
      '←',
      '↑',
      '↓',
      '→',
    ]) {
      expect(keys.has(key), `${key} is not in the registry`).toBe(true);
    }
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
