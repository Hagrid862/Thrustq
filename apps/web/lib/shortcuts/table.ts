import { type ShortcutDefinition, type ShortcutScope, shortcuts } from './definitions';
import { formatChord } from './keys';

/** Where a shortcut works, in the words of the README table. */
export const shortcutScopeNames: Record<ShortcutScope, string> = {
  global: 'Anywhere',
  list: 'In a list',
  board: 'On the board',
  issue: 'On the selected or open issue',
  dialog: 'In a dialog',
  editor: 'In the Markdown editor',
};

export const shortcutTableHeader = ['Shortcut', 'Action', 'Where'] as const;

/**
 * The rows of the shortcut table of the README, one per entry of the registry, in its order: every key of the entry
 * (`J` / `↓`), its words and its scope. Keys are written the Apple way (`⌘K`); the README says `Ctrl` replaces `⌘`
 * elsewhere. A test compares the README with this, so a key added, changed or removed in `definitions.ts` fails until
 * the README says the same (#123).
 */
export function shortcutRows(): string[][] {
  return Object.values<ShortcutDefinition>(shortcuts).map(({ scope, label, keys, after }) => [
    keys
      .map((chord) => (after ? [after, chord] : [chord]).map((key) => `\`${formatChord(key, true)}\``).join(' then '))
      .join(' / '),
    label,
    shortcutScopeNames[scope],
  ]);
}

/** The table as Markdown, padded so the raw README reads as a table too. */
export function shortcutTableMarkdown(): string {
  const rows = [[...shortcutTableHeader], ...shortcutRows()];
  const widths = shortcutTableHeader.map((_, column) => Math.max(...rows.map((row) => (row[column] ?? '').length)));
  const line = (cells: readonly string[]) =>
    `| ${cells.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join(' | ')} |`;
  const [header, ...body] = rows;
  return [line(header ?? []), `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |`, ...body.map(line)].join(
    '\n',
  );
}
