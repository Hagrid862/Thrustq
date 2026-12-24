/**
 * What "Copy git branch name" does besides copying (#693): move the issue to In Progress, and assign it to you. Both are
 * off until the person turns them on on the Profile page. Kept per browser in `localStorage`, like the other things
 * about this keyboard and screen (`lib/shortcuts/preference.ts`).
 */
export type BranchCopyAction = 'start' | 'assign';

const KEYS: Record<BranchCopyAction, string> = {
  start: 'thrustq-branch-copy-starts',
  assign: 'thrustq-branch-copy-assigns',
};

const listeners = new Set<() => void>();

/** The choice while storage refuses writes (a full quota, a locked profile): it then holds as long as the page. */
const unsaved = new Map<BranchCopyAction, boolean>();

export function branchCopyDoes(action: BranchCopyAction): boolean {
  const kept = unsaved.get(action);
  if (kept !== undefined) return kept;
  try {
    return window.localStorage.getItem(KEYS[action]) === 'on';
  } catch {
    return false;
  }
}

export function setBranchCopyDoes(action: BranchCopyAction, enabled: boolean) {
  try {
    if (enabled) window.localStorage.setItem(KEYS[action], 'on');
    else window.localStorage.removeItem(KEYS[action]);
    unsaved.delete(action);
  } catch {
    unsaved.set(action, enabled);
  }
  for (const listener of listeners) listener();
}

export function subscribeToBranchCopy(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
