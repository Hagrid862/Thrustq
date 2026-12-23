/**
 * Open forms that are not sent yet, kept across a page load the app makes itself (a newer build, a sign-in in another
 * tab). `sessionStorage`: this tab only, and gone with it. Each is kept for one person in one workspace. Sign-out and a
 * check of the session that names someone else clear them (`clearKeptForms`), and a form opened before a sign-out is
 * not given back after it, whichever tab signed out.
 */
import { signOutMark } from './auth/sign-out-state';

const PREFIX = 'thrustq:kept:';

export type FormOwner = { userId: string; workspaceId: string };

const keyOf = ({ userId, workspaceId }: FormOwner, name: string) => `${PREFIX}${userId}:${workspaceId}:${name}`;

/**
 * Where the build before kept the create issue form, as the form itself and with no sign-out mark. A tab that loads
 * this build for the first time may hold one.
 */
const EARLIER_PREFIX = 'thrustq:create-issue:';

const earlierKeyOf = ({ userId, workspaceId }: FormOwner) => `${EARLIER_PREFIX}${userId}:${workspaceId}`;

/** `since` is the sign-out mark from when the form was opened. */
export function keepForm(owner: FormOwner, name: string, value: object, since = signOutMark()): void {
  try {
    window.sessionStorage.setItem(keyOf(owner, name), JSON.stringify({ since, value }));
  } catch {
    // Blocked or full: the form is lost with the page.
  }
}

/** What was kept, or `null`. Its shape is the caller's to check: an earlier build may have written it. */
export function readKeptForm(owner: FormOwner, name: string): Record<string, unknown> | null {
  try {
    const stored = window.sessionStorage.getItem(keyOf(owner, name));
    if (stored === null && name === 'issue') {
      const earlier: unknown = JSON.parse(window.sessionStorage.getItem(earlierKeyOf(owner)) ?? 'null');
      return typeof earlier === 'object' ? (earlier as Record<string, unknown> | null) : null;
    }
    const kept: unknown = JSON.parse(stored ?? 'null');
    if (typeof kept !== 'object' || kept === null) return null;
    const { since, value } = kept as { since?: unknown; value?: unknown };
    if (since !== signOutMark() || typeof value !== 'object' || value === null) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Whether a form whose name starts with `prefix` is kept: the page draws what will take it back at once. */
export function hasKeptForm(owner: FormOwner, prefix: string): boolean {
  try {
    return Object.keys(window.sessionStorage).some((key) => key.startsWith(keyOf(owner, prefix)));
  } catch {
    return false;
  }
}

export function forgetKeptForm(owner: FormOwner, name: string): void {
  try {
    window.sessionStorage.removeItem(keyOf(owner, name));
    if (name === 'issue') window.sessionStorage.removeItem(earlierKeyOf(owner));
  } catch {
    // Blocked: nothing was kept either.
  }
}

/** Forgets every kept form (sign-out), or every one but `keep`'s (someone else signed in). */
export function clearKeptForms(keep?: FormOwner): void {
  const kept = keep && keyOf(keep, '');
  const earlier = keep && earlierKeyOf(keep);
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      const theirs =
        (key.startsWith(PREFIX) && !(kept && key.startsWith(kept))) ||
        (key.startsWith(EARLIER_PREFIX) && key !== earlier);
      if (theirs) window.sessionStorage.removeItem(key);
    }
  } catch {
    // Blocked: nothing was kept either.
  }
}
