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
    const kept: unknown = JSON.parse(window.sessionStorage.getItem(keyOf(owner, name)) ?? 'null');
    if (typeof kept !== 'object' || kept === null) return null;
    const { since, value } = kept as { since?: unknown; value?: unknown };
    if (since !== signOutMark() || typeof value !== 'object' || value === null) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function forgetKeptForm(owner: FormOwner, name: string): void {
  try {
    window.sessionStorage.removeItem(keyOf(owner, name));
  } catch {
    // Blocked: nothing was kept either.
  }
}

/** Forgets every kept form (sign-out), or every one but `keep`'s (someone else signed in). */
export function clearKeptForms(keep?: FormOwner): void {
  const kept = keep && keyOf(keep, '');
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(PREFIX) && !(kept && key.startsWith(kept))) window.sessionStorage.removeItem(key);
    }
  } catch {
    // Blocked: nothing was kept either.
  }
}
