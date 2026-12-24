/**
 * The issues the person opened last (#699), for the command menu. Ids only, kept per browser and per person in
 * `localStorage`; the menu reads the titles from the local copy, so an issue the person lost is not listed. Sign-out
 * forgets them.
 */
const PREFIX = 'thrustq-recent-issues:';
export const RECENT_LIMIT = 10;

const listeners = new Set<() => void>();
/** What was read last, so a snapshot is the same array while the stored text is. */
const read = new Map<string, { text: string; ids: readonly string[] }>();
const NONE: readonly string[] = [];

const keyOf = (workspaceId: string, userId: string) => `${PREFIX}${workspaceId}:${userId}`;

function parse(text: string): readonly string[] {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : NONE;
  } catch {
    return NONE;
  }
}

export function recentIssueIds(workspaceId: string, userId: string): readonly string[] {
  const key = keyOf(workspaceId, userId);
  let text: string;
  try {
    text = window.localStorage.getItem(key) ?? '[]';
  } catch {
    return NONE;
  }
  const known = read.get(key);
  if (known?.text === text) return known.ids;
  const ids = parse(text);
  read.set(key, { text, ids });
  return ids;
}

export function recordRecentIssue(workspaceId: string, userId: string, issueId: string) {
  const ids = recentIssueIds(workspaceId, userId);
  if (ids[0] === issueId) return;
  const next = [issueId, ...ids.filter((id) => id !== issueId)].slice(0, RECENT_LIMIT);
  try {
    window.localStorage.setItem(keyOf(workspaceId, userId), JSON.stringify(next));
  } catch {
    // A full or blocked storage: the list is only a shortcut.
    return;
  }
  for (const listener of listeners) listener();
}

export function subscribeToRecentIssues(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** Forgets every list but those of the people and workspaces `keep` names. */
export function clearRecentIssues(keep: readonly { workspaceId: string; userId: string }[] = []) {
  read.clear();
  const kept = new Set(keep.map(({ workspaceId, userId }) => keyOf(workspaceId, userId)));
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(PREFIX) && !kept.has(key)) window.localStorage.removeItem(key);
    }
  } catch {
    // No storage: nothing was kept.
  }
}
