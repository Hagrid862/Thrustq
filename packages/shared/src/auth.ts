import { z } from 'zod';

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
