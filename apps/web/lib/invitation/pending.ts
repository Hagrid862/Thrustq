import { INVITATION_ACCEPT_PATH, INVITATION_EXPIRES_IN_DAYS, invitationTokenSchema } from '@thrustq/shared';

/**
 * The invitation link's token, kept in this browser while the person signs in (F3 step 2). It can't travel in the
 * address: `/sign-in?returnTo=…` is a query string, which reaches servers and logs, while the link keeps the token in
 * the fragment on purpose (ADR 0003). So `/invite` reads the fragment, takes it out of the address and keeps the token
 * here, and the sign-in request and `/invite` after it read it back. `localStorage`, not `sessionStorage`: the magic
 * link opens in a new tab, which has no session storage of the first one. An invitation lives 7 days at most, and
 * every end state forgets the token, and one that is never used stops being read after that long (`savedAt`), so a
 * token left by someone who never signed in can't be sent for a different person on a shared browser.
 */
export const pendingInvitationKey = 'thrustq:invitation-token';

/** The page the invitation link opens, and where sign-in leads back to (`returnTo`). */
export const invitePath = INVITATION_ACCEPT_PATH;

/** The token of an invitation link from its fragment (`#token=…`), or `undefined` when the fragment holds none. */
export function invitationTokenFromHash(hash: string): string | undefined {
  const value = new URLSearchParams(hash.replace(/^#/, '')).get('token') ?? '';
  return invitationTokenSchema.safeParse(value).success ? value : undefined;
}

/** Storage can be missing or throw (private windows, blocked site data): the page then works for this visit only. */
function storage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

const maxAgeMs = INVITATION_EXPIRES_IN_DAYS * 24 * 60 * 60 * 1000;

/** Keeps the token for the sign-in round trip. Never throws. */
export function rememberInvitationToken(token: string, now = Date.now()): void {
  try {
    storage()?.setItem(pendingInvitationKey, JSON.stringify({ token, savedAt: now }));
  } catch {
    // Full or blocked: the person can open the link from the email again.
  }
}

/** The kept token, or `undefined` when there is none, it isn't a token or it is older than an invitation lives. */
export function readInvitationToken(now = Date.now()): string | undefined {
  try {
    const kept: unknown = JSON.parse(storage()?.getItem(pendingInvitationKey) ?? 'null');
    if (typeof kept !== 'object' || kept === null || !('token' in kept) || !('savedAt' in kept)) return undefined;
    const { token, savedAt } = kept;
    if (typeof savedAt !== 'number' || now - savedAt > maxAgeMs || now < savedAt) return undefined;
    return invitationTokenSchema.safeParse(token).success ? (token as string) : undefined;
  } catch {
    return undefined;
  }
}

/** Forgets the token: the invitation was used, can't be used, or isn't this person's to keep. Never throws. */
export function forgetInvitationToken(): void {
  try {
    storage()?.removeItem(pendingInvitationKey);
  } catch {
    // Nothing to do: it is replaced by the next link, and expires with the invitation.
  }
}

/**
 * The token to send with a sign-in request that returns to `returnTo` (F3): the kept one when sign-in leads back to the
 * invitation page, none for any other page. The email form and "Resend link" both ask here, so they can't drift apart.
 */
export function invitationTokenFor(returnTo: string): string | undefined {
  return returnTo === invitePath ? readInvitationToken() : undefined;
}
