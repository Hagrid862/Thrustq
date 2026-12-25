/**
 * Who was signed in last time, per workspace address, in `localStorage`: what lets the local copy open before
 * `GET /api/auth/me` answers. Without imports, so the `401` redirect of the API client can forget it too.
 */
export type SyncIdentity = { userId: string; workspaceId: string };

const HINT_PREFIX = 'thrustq:workspace:';

/**
 * Who was signed in to the workspace at this address last time, so the local copy opens before `GET /api/auth/me`
 * answers (or offline). Only a hint: the answer of `/api/auth/me` wins.
 */
export function readIdentityHint(slug: string): SyncIdentity | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(HINT_PREFIX + slug) ?? 'null');
    if (value === null || typeof value !== 'object') return null;
    const { userId, workspaceId } = value as Record<string, unknown>;
    return typeof userId === 'string' && typeof workspaceId === 'string' ? { userId, workspaceId } : null;
  } catch {
    return null;
  }
}

export function writeIdentityHint(slug: string, identity: SyncIdentity): void {
  try {
    localStorage.setItem(HINT_PREFIX + slug, JSON.stringify(identity));
  } catch {
    // Storage blocked: the next start waits for `/api/auth/me`.
  }
}

/** Everyone this browser remembers, one per workspace address. */
export function identityHints(): SyncIdentity[] {
  try {
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(HINT_PREFIX))
      .flatMap((key) => readIdentityHint(key.slice(HINT_PREFIX.length)) ?? []);
  } catch {
    return [];
  }
}

/** Whether a `storage` event's key is the hint of this workspace address. */
export const isIdentityHintKey = (key: string | null, slug: string): boolean => key === HINT_PREFIX + slug;

// Outside `HINT_PREFIX` too, but forgotten with the hints: what a person with several workspaces (#716) moves between.
const LIST_KEY = 'thrustq:workspaces';
const LAST_KEY = 'thrustq:last-workspace';

export type RememberedWorkspace = { id: string; name: string; slug: string };

export type RememberedWorkspaces = {
  userId: string;
  workspaces: RememberedWorkspace[];
  canCreate: boolean;
};

const listeners = new Set<() => void>();

/** Calls `listener` when the remembered list changes, here or in another tab. */
export function onWorkspacesRemembered(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** Notes what `GET /api/auth/me` answered, so the switcher has its list at once, offline too. */
export function rememberWorkspaces({ userId, workspaces, canCreate }: RememberedWorkspaces): void {
  try {
    const list = workspaces.map(({ id, name, slug }) => ({ id, name, slug }));
    const value = JSON.stringify({ userId, workspaces: list, canCreate });
    // Written only when it changes: every write is a `storage` event in the other tabs.
    if (localStorage.getItem(LIST_KEY) === value) return;
    localStorage.setItem(LIST_KEY, value);
    for (const listener of listeners) listener();
  } catch {
    // Storage blocked: the switcher offers the open workspace alone.
  }
}

/** The stored text, so that `useSyncExternalStore` can compare it; `parseWorkspaces` reads it. */
export function rememberedWorkspacesText(): string | null {
  try {
    return localStorage.getItem(LIST_KEY);
  } catch {
    return null;
  }
}

export function parseWorkspaces(text: string | null): RememberedWorkspaces | null {
  try {
    const value = JSON.parse(text ?? 'null') as Partial<RememberedWorkspaces> | null;
    return typeof value?.userId === 'string' && Array.isArray(value.workspaces)
      ? { userId: value.userId, workspaces: value.workspaces, canCreate: value.canCreate === true }
      : null;
  } catch {
    return null;
  }
}

/**
 * The workspaces of an answer of `GET /api/auth/me`. An API from before #716, which this app can reach while a release
 * deploys or after the API alone was rolled back, sends only `workspace`: that one, and those this browser remembers
 * of the person, so that no copy of theirs is taken for one of a workspace they left.
 */
export function workspacesOf(me: {
  user: { id: string };
  workspace?: RememberedWorkspace | null;
  workspaces?: readonly RememberedWorkspace[];
}): readonly RememberedWorkspace[] {
  if (Array.isArray(me.workspaces)) return me.workspaces;
  const { workspace } = me;
  if (!workspace) return [];
  const remembered = parseWorkspaces(rememberedWorkspacesText());
  const others = remembered?.userId === me.user.id ? remembered.workspaces : [];
  return [workspace, ...others.filter(({ id }) => id !== workspace.id)];
}

/** Notes the workspace last opened, which the start page opens next time. */
export function rememberLastWorkspace({ userId, workspaceId }: SyncIdentity): void {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ userId, workspaceId }));
  } catch {
    // Storage blocked: the start page opens the first one.
  }
}

/** The ID of the workspace this person opened last in this browser. */
export function lastWorkspaceId(userId: string): string | null {
  try {
    const value = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as Partial<SyncIdentity> | null;
    return value?.userId === userId && typeof value.workspaceId === 'string' ? value.workspaceId : null;
  } catch {
    return null;
  }
}

/**
 * Forgets every remembered person (sign-out, a `401`): a hint names a person and workspace, and opens their copy
 * without a session. With `keep`, the hints that name them stay, and so do the list and the last workspace of a person
 * it keeps.
 */
export function clearIdentityHints(keep?: (identity: SyncIdentity) => boolean): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(HINT_PREFIX)) continue;
      const identity = keep && readIdentityHint(key.slice(HINT_PREFIX.length));
      if (identity && keep(identity)) continue;
      localStorage.removeItem(key);
    }
    const last = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as SyncIdentity | null;
    if (!(keep && last && keep(last))) localStorage.removeItem(LAST_KEY);
    const list = parseWorkspaces(localStorage.getItem(LIST_KEY));
    const kept = keep && list?.workspaces.some(({ id }) => keep({ userId: list.userId, workspaceId: id }));
    if (!kept) localStorage.removeItem(LIST_KEY);
  } catch {
    // Storage blocked: there is no hint to forget.
  }
}

/** Forgets the person remembered for one workspace address (removed from the workspace). */
export function clearIdentityHint(slug: string): void {
  try {
    localStorage.removeItem(HINT_PREFIX + slug);
  } catch {
    // Storage blocked: there is no hint to forget.
  }
}

// Outside `HINT_PREFIX`: forgetting everyone keeps it.
const SIGN_IN_KEY = 'thrustq:sign-in';

/** Notes, for every tab, that someone has just signed in: what was asked before may name someone else. */
export function markSignIn(): void {
  try {
    localStorage.setItem(SIGN_IN_KEY, `${Date.now()}:${Math.random()}`);
  } catch {
    // Storage blocked: a late answer is told apart by the hints alone.
  }
}

/** Changes with every sign-in in this browser. */
export function signInMark(): string | null {
  try {
    return localStorage.getItem(SIGN_IN_KEY);
  } catch {
    return null;
  }
}

const SIGN_IN_LOCK = 'thrustq:sign-in';

/** How long a sign-in and a deletion wait for each other before the one waiting goes ahead. */
export const SIGN_IN_WAIT_MS = 10_000;

const lockManager = () => (typeof navigator === 'undefined' ? undefined : navigator.locks);

/** Runs `run` holding the sign-in lock, or without it once the wait was too long. Without Web Locks it just runs. */
async function withSignInLock<T>(mode: LockMode, run: () => Promise<T>): Promise<T> {
  const locks = lockManager();
  if (!locks) return run();
  let started = false;
  const once = () => {
    started = true;
    return run();
  };
  try {
    return await locks.request(SIGN_IN_LOCK, { mode, signal: AbortSignal.timeout(SIGN_IN_WAIT_MS) }, once);
  } catch (error) {
    if (started) throw error;
    return run();
  }
}

/**
 * Runs a sign-in, from the request to `markSignIn`, apart from `whileNobodySignsIn`: the cookie is set before the page
 * can note it, and no deletion decided from an older answer may run in between. A deletion already running is waited
 * for, but one that never ends must not keep the person out.
 */
export function whileSigningIn<T>(run: () => Promise<T>): Promise<T> {
  return withSignInLock('exclusive', run);
}

/**
 * Runs `run` while no tab of this browser is signing in; tabs run it side by side. A sign-in that never ends must not
 * keep the other tabs from opening their copy.
 */
export function whileNobodySignsIn<T>(run: () => Promise<T>): Promise<T> {
  return withSignInLock('shared', run);
}
