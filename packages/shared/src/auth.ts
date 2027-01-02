import { z } from 'zod';
import { invitationTokenSchema } from './invitation.js';
import { workspaceRoleSchema } from './organization.js';

// Sign-in (F1, D16, D17; ADR 0003 "Sign-in").

/** The longest address SMTP can deliver to (RFC 5321). */
export const EMAIL_MAX_LENGTH = 254;

/**
 * An email address, trimmed and lowercased: the form `user.email` and `sign_in_request.email` are stored in, so the
 * same person always matches the same rows.
 */
export const emailSchema = z.string().trim().toLowerCase().max(EMAIL_MAX_LENGTH).pipe(z.email());

/** The longest `redirectPath`. */
export const REDIRECT_PATH_MAX_LENGTH = 2048;

/** The characters of a `redirectPath`: printable ASCII without a backslash, starting with one `/`. */
export const REDIRECT_PATH_PATTERN = /^\/(?![/\\])[!-[\]-~]*$/;

/** True when a value that matches `REDIRECT_PATH_PATTERN` is a page of the web app, written the way browsers read it. */
function isPagePath(value: string): boolean {
  // Any host works: the value is a path, so it can't name another one.
  const { pathname, search, hash } = new URL(value, 'http://same-origin.invalid');
  // The parser resolves `.` and `..` (`%2e` too), drops an empty `?` or `#` and percent-encodes some characters.
  if (`${pathname}${search}${hash}` !== value) return false;
  // An empty segment, or an encoded slash or backslash, can turn into `//host` once something decodes the path.
  if (/\/\/|%2f|%5c/i.test(pathname)) return false;
  // Back to sign-in would be a loop, and `/api/*` is not a page.
  return !/^\/(api|sign-in)(\/|$)/.test(pathname);
}

/**
 * A page of this site to open after sign-in (an invitation, say): no scheme and no host. It accepts only values the web
 * app's `safeReturnTo` returns unchanged.
 */
export const redirectPathSchema = z
  .string()
  .max(REDIRECT_PATH_MAX_LENGTH)
  // `abort`: `isPagePath` only gets values that match.
  .regex(REDIRECT_PATH_PATTERN, { abort: true })
  .refine(isPagePath, 'Must be the path of a page on this site');

/** `POST /api/auth/sign-in`: asks for the sign-in email. */
export const signInRequestSchema = z.object({
  email: emailSchema,
  /** Where to go once signed in. Kept with the request and used by the confirmation. */
  redirectPath: redirectPathSchema.optional(),
  /**
   * The token of an invitation link the person opened. A valid, pending one lets any address ask for the email, and
   * the confirmation then lets a new person in (D18). An unknown or used one changes nothing: the answer is the same.
   */
  invitationToken: invitationTokenSchema.optional(),
});

export type SignInRequest = z.infer<typeof signInRequestSchema>;

/**
 * The answer to a sign-in request. Always this shape and status 200:
 * - `email_sent`: the email with the link and the code is on its way ("Check your email").
 * - `invite_only`: the address may not sign in yet, and no email was sent ("Thrustq is invite-only for now").
 *
 * It never says why an address may sign in (an account, the allowlist, the first user or an invitation).
 */
export const signInRequestResultSchema = z.object({
  status: z.enum(['email_sent', 'invite_only']),
});

export type SignInRequestResult = z.infer<typeof signInRequestResultSchema>;

/** How long the link and the code of one sign-in email work (ADR 0003). */
export const SIGN_IN_EXPIRES_IN_MINUTES = 15;

/** Wrong codes before a sign-in request is used up (ADR 0003). */
export const SIGN_IN_MAX_CODE_ATTEMPTS = 5;

/** The link token of a sign-in email: 32 random bytes as base64url (43 characters). */
export const signInTokenSchema = z.string().regex(/^[\w-]{43}$/, 'Must be the token from the sign-in link');

/** The 6-digit sign-in code from the email. Spaces a person types around or inside it are dropped. */
export const signInCodeSchema = z
  .string()
  .transform((value) => value.replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'Must be the 6-digit code from the email'));

/**
 * `POST /api/auth/sign-in/link`: what the page a magic link opens asks before it offers to sign in, so the person sees
 * which account the link is for. It uses nothing up and signs nobody in.
 */
export const signInLinkSchema = z.object({ token: signInTokenSchema }).strict();

export type SignInLink = z.infer<typeof signInLinkSchema>;

/**
 * The answer about a link:
 * - `valid`: `email` is the address the link signs in. `signedInAs` is the address of another account this browser is
 *   signed in to, which signing in would replace; null when there is none, or when it is the link's own.
 * - `expired`: as for a confirmation.
 */
export const signInLinkResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('valid'), email: z.string(), signedInAs: z.string().nullable() }),
  z.object({ status: z.literal('expired') }),
]);

export type SignInLinkResult = z.infer<typeof signInLinkResultSchema>;

/**
 * `POST /api/auth/sign-in/confirm`: uses a sign-in email, by its link token (the "Sign in" button of the page the link
 * opens) or by its code with the address it was sent to. Opening the link alone never signs in (ADR 0003).
 * `switchAccount` says the person chose to leave the account this browser is signed in to (see `other_account`).
 */
export const signInConfirmSchema = z.union([
  z.object({ token: signInTokenSchema, switchAccount: z.boolean().optional() }).strict(),
  z.object({ email: emailSchema, code: signInCodeSchema }).strict(),
]);

export type SignInConfirm = z.infer<typeof signInConfirmSchema>;

/**
 * The answer to a confirmation. Always status 200 (429 only for rate limits):
 * - `signed_in`: the session cookie is set. `redirectPath` is the page asked for with the sign-in request, if any.
 * - `wrong_code`: the code doesn't match; the same email still works ("That code doesn't match").
 * - `expired`: the link or code has expired, was used, was voided by a newer email or by too many wrong codes, or
 *   there is no such sign-in ("This link has expired, send a new one").
 * - `invite_only`: the email was valid, but the address may no longer sign in, e.g. someone else became the first
 *   user meanwhile (D17). The sign-in is used up and nobody is signed in.
 * - `other_account`: a link, in a browser signed in to another account, without `switchAccount`. Nothing is used up
 *   and the session stays. `email` is the link's address, `signedInAs` the one of the session.
 */
export const signInConfirmResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('signed_in'), redirectPath: redirectPathSchema.nullable() }),
  z.object({ status: z.literal('wrong_code') }),
  z.object({ status: z.literal('expired') }),
  z.object({ status: z.literal('invite_only') }),
  z.object({ status: z.literal('other_account'), email: z.string(), signedInAs: z.string() }),
]);

export type SignInConfirmResult = z.infer<typeof signInConfirmResultSchema>;

/** How long a session lasts without use; each use pushes the end forward again (ADR 0003). */
export const SESSION_LIFETIME_DAYS = 30;

/** A session ends this many days after it was created, however often it is used (P19). */
export const SESSION_MAX_AGE_DAYS = 90;

/** One workspace the person is a current member of, as `GET /api/auth/me` lists it. */
export const currentUserWorkspaceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  role: workspaceRoleSchema,
  /** The workspace's logo (`GET /api/pictures/{id}`), for the switcher. Null: its initials. */
  logoId: z.uuid().nullable(),
});

export type CurrentUserWorkspace = z.infer<typeof currentUserWorkspaceSchema>;

/**
 * `GET /api/auth/me`: who is signed in and where. A person can be in several workspaces (#716). For an API token,
 * `workspace` and `workspaces` hold the one workspace the token reaches, or nothing.
 */
export const currentUserSchema = z.object({
  user: z.object({ id: z.uuid(), email: z.string(), name: z.string().nullable() }),
  /** The first of `workspaces`: the one a client opens when it has no other. Null when there is none (F1, F3). */
  workspace: z.object({ id: z.uuid(), name: z.string(), slug: z.string(), role: workspaceRoleSchema }).nullable(),
  /** Every workspace the person is a current member of, the one joined first first. */
  workspaces: z.array(currentUserWorkspaceSchema),
  /**
   * Whether `POST /api/workspaces` would let the person create one now: they are on the allowlist, or theirs is the
   * first account and no workspace exists yet or they own one (D17). With a null `workspace`, false is the
   * invite-only state of F1.
   */
  canCreateWorkspace: z.boolean(),
});

export type CurrentUser = z.infer<typeof currentUserSchema>;

/**
 * The answer to `POST /api/auth/sign-out` (F21): always `signed_out`, also when there was no valid session. The
 * session the cookie named, if any, is revoked and the cookie is cleared.
 */
export const signOutResultSchema = z.object({ status: z.literal('signed_out') });

export type SignOutResult = z.infer<typeof signOutResultSchema>;
