import { z } from 'zod';
import { timestampSchema } from './sync/types.js';

// The person's own sessions (#700, ADR 0003 "Sessions"): where they are signed in, ending one, and ending all. Plain
// endpoints: sessions don't sync, and they belong to the person, not to a workspace. API tokens are not sessions.

/** One open session. Never carries the cookie token or its hash. */
export const userSessionSchema = z.object({
  id: z.uuid(),
  /** The `User-Agent` of the sign-in, cut to 512 characters. Null when the browser sent none. */
  userAgent: z.string().nullable(),
  createdAt: timestampSchema,
  /** Written at most once an hour. */
  lastUsedAt: timestampSchema,
  expiresAt: timestampSchema,
  /** The session of the request that asked. */
  current: z.boolean(),
});

export type UserSession = z.infer<typeof userSessionSchema>;

/** `GET /api/auth/sessions`: the current one first, then the most recently used. */
export const userSessionListSchema = z.object({ sessions: z.array(userSessionSchema) });

export type UserSessionList = z.infer<typeof userSessionListSchema>;

/** `DELETE /api/auth/sessions/{sessionId}`. */
export const userSessionParamsSchema = z.object({ sessionId: z.uuid() });

export type UserSessionParams = z.infer<typeof userSessionParamsSchema>;

/** The answer to ending one session. `signedOut` says it was the request's own, whose cookie is now cleared. */
export const revokeSessionResultSchema = z.object({ status: z.literal('revoked'), signedOut: z.boolean() });

export type RevokeSessionResult = z.infer<typeof revokeSessionResultSchema>;

/** The answer to `DELETE /api/auth/sessions` ("sign out everywhere"): every session is ended, this one too. */
export const signOutEverywhereResultSchema = z.object({ status: z.literal('signed_out') });

export type SignOutEverywhereResult = z.infer<typeof signOutEverywhereResultSchema>;
