/** The sections of the shortcut sheet (`?`, #699), read from the one table of shortcuts. */
import { type ShortcutDefinition, type ShortcutId, shortcuts } from './definitions';
import { shortcutScopeNames } from './table';

export type SheetRow = {
  id: ShortcutId;
  label: string;
  after?: ShortcutDefinition['after'];
  keys: ShortcutDefinition['keys'];
};
export type SheetSection = { title: string; rows: SheetRow[] };

/** In the order a person meets them: everywhere, going somewhere, then what is selected. */
const order = ['Anywhere', 'Go to', 'Open', 'list', 'board', 'issue', 'dialog', 'editor'] as const;

function sectionOf({ scope, after }: ShortcutDefinition): (typeof order)[number] {
  if (after) return after.key === 'g' ? 'Go to' : 'Open';
  return scope === 'global' ? 'Anywhere' : scope;
}

const title = (section: (typeof order)[number]) =>
  section === 'Anywhere' || section === 'Go to' || section === 'Open' ? section : shortcutScopeNames[section];

/** The sections with the shortcuts whose words (or section) hold `query`; an empty query lists all. */
export function shortcutSheet(query: string): SheetSection[] {
  const wanted = query.trim().toLowerCase();
  const entries = Object.entries<ShortcutDefinition>(shortcuts) as [ShortcutId, ShortcutDefinition][];
  return order.flatMap((section) => {
    const rows = entries
      .filter(([, definition]) => sectionOf(definition) === section)
      .filter(([, { label }]) => !wanted || `${title(section)} ${label}`.toLowerCase().includes(wanted))
      .map(([id, { label, after, keys }]) => ({ id, label, after, keys }));
    return rows.length > 0 ? [{ title: title(section), rows }] : [];
  });
}
