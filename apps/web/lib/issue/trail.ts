/**
 * The order of the last list or board on screen (#699), so the issue view can go to the previous and next issue of it.
 * Kept per tab (`sessionStorage`) and per person, so a reload of the issue keeps it.
 */
const PREFIX = 'thrustq-issue-trail:';

const memory = new Map<string, readonly string[]>();

const keyOf = (workspaceId: string, userId: string) => `${PREFIX}${workspaceId}:${userId}`;

export function rememberTrail(workspaceId: string, userId: string, issueIds: readonly string[]) {
  const key = keyOf(workspaceId, userId);
  memory.set(key, issueIds);
  try {
    window.sessionStorage.setItem(key, JSON.stringify(issueIds));
  } catch {
    // No room or no storage: the copy in memory serves until a reload.
  }
}

export function issueTrail(workspaceId: string, userId: string): readonly string[] {
  const key = keyOf(workspaceId, userId);
  const known = memory.get(key);
  if (known) return known;
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Forgets every list but those of the people and workspaces `keep` names. */
export function clearTrails(keep: readonly { workspaceId: string; userId: string }[] = []) {
  const kept = new Set(keep.map(({ workspaceId, userId }) => keyOf(workspaceId, userId)));
  for (const key of memory.keys()) if (!kept.has(key)) memory.delete(key);
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(PREFIX) && !kept.has(key)) window.sessionStorage.removeItem(key);
    }
  } catch {
    // No storage: nothing was kept.
  }
}
