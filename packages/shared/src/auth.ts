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

/**
 * A path on this site to open after sign-in (an invitation, say). Printable ASCII, starting with one `/`: no scheme,
 * no host, no `//` or `/\`, which browsers read as another site, and no backslash anywhere.
 */
export const REDIRECT_PATH_PATTERN = /^\/(?![/\\])[!-[\]-~]*$/;

export const redirectPathSchema = z.string().max(REDIRECT_PATH_MAX_LENGTH).regex(REDIRECT_PATH_PATTERN);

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
