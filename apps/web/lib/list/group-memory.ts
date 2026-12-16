import type { IssueStatus } from '@thrustq/shared';

/**
 * Which groups of a list are collapsed, by the list's `memoryKey`, so `Esc` or the browser's back from an issue brings
 * the list back with the groups the person had open, and a selection inside an opened group has a row to return to.
 * Kept in memory for the session, like the selection (`use-selection`): gone on reload. The saved state per account
 * (#449, `use-group-collapse`) is separate: it only decides where a list with nothing remembered here starts.
 */
const memory = new Map<string, ReadonlySet<IssueStatus>>();

/** The collapsed groups this list had when it was last on screen, or `undefined` when it has none to return to. */
export function rememberedCollapsed(key: string): ReadonlySet<IssueStatus> | undefined {
  return memory.get(key);
}

/** Remembers the collapsed groups of a list. */
export function rememberCollapsed(key: string, collapsed: ReadonlySet<IssueStatus>) {
  memory.set(key, collapsed);
}

/** Forgets every remembered group: a test starts from none. */
export function clearGroupMemory() {
  memory.clear();
}
