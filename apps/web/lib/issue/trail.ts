/**
 * The order of the last list or board on screen (#699), so the issue view can go to the previous and next issue of it.
 * Kept per tab (`sessionStorage`), so a reload of the issue keeps it; a page opened straight from a link has none.
 */
const PREFIX = 'thrustq-issue-trail:';

const memory = new Map<string, readonly string[]>();

export function rememberTrail(workspaceId: string, issueIds: readonly string[]) {
  memory.set(workspaceId, issueIds);
  try {
    window.sessionStorage.setItem(`${PREFIX}${workspaceId}`, JSON.stringify(issueIds));
  } catch {
    // No room or no storage: the copy in memory serves until a reload.
  }
}

export function issueTrail(workspaceId: string): readonly string[] {
  const known = memory.get(workspaceId);
  if (known) return known;
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(`${PREFIX}${workspaceId}`) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function clearTrails() {
  memory.clear();
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(PREFIX)) window.sessionStorage.removeItem(key);
    }
  } catch {
    // No storage: nothing was kept.
  }
}
