import { z } from 'zod';
import { timestampSchema } from './sync/types.js';

// Personal access tokens (epic #403, issue #404): a credential of its own for an agent, a script or the MCP server.
// Opaque and random like a session (ADR 0003), never a JWT. Plain endpoints, not sync mutations: tokens don't sync.

/**
 * What every token starts with. Public on purpose, so a secret scanner can find a leaked token; the rest is 32 random
 * bytes as base64url.
 */
export const API_TOKEN_PREFIX = 'tq_pat_';

/**
 * The shape of every token: the prefix and 43 base64url characters (50 in all). Anything else is refused before a
 * query. The prefix says what kind of bearer it is, so later kinds (the native access tokens of ADR 0003) get their
 * own, and a secret scanner has a pattern that finds nothing else.
 */
export const API_TOKEN_PATTERN = /^tq_pat_[A-Za-z0-9_-]{43}$/;

/** At most this many tokens per person that are not revoked and not expired. */
export const API_TOKEN_MAX_ACTIVE = 20;

/** The longest lifetime a token can be given. There is no token that never expires. */
export const API_TOKEN_MAX_EXPIRES_IN_DAYS = 365;

/** The longest `name`. */
export const API_TOKEN_NAME_MAX_LENGTH = 80;

/**
 * What a token may do, never more than its owner may do. A token reaches only the routes that opt in with
 * `@AllowApiToken('read' | 'read_write')` (every other route is 403 for any token): `read` is any valid token,
 * `read_write` only a token with this scope. The scope is the route's to ask for, never read from the HTTP method.
 */
export const apiTokenScopeSchema = z.enum(['read', 'read_write']);

export type ApiTokenScope = z.infer<typeof apiTokenScopeSchema>;

/** `POST /api/tokens`. */
export const createApiTokenSchema = z.strictObject({
  /** What the token is for ("Claude on my laptop"), so the person can tell tokens apart in the list. */
  name: z.string().trim().min(1).max(API_TOKEN_NAME_MAX_LENGTH),
  scope: apiTokenScopeSchema,
  /** Days from now. 1 to 365: a token always expires. */
  expiresInDays: z.int().min(1).max(API_TOKEN_MAX_EXPIRES_IN_DAYS),
});

export type CreateApiToken = z.infer<typeof createApiTokenSchema>;

/** One token as its owner sees it. Never the secret or its hash. */
export const apiTokenSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  scope: apiTokenScopeSchema,
  /** The one workspace the token reaches (#716). Null when its owner is not in it any more: it reaches nothing. */
  workspace: z.object({ id: z.uuid(), name: z.string(), slug: z.string() }).nullable(),
  expiresAt: timestampSchema,
  /** Written at most once a minute. Null until the token is first used. */
  lastUsedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
});

export type ApiToken = z.infer<typeof apiTokenSchema>;

/** The answer to `POST /api/tokens`. `secret` is shown once: only its hash is stored, so a lost token needs a new one. */
export const createApiTokenResultSchema = z.object({
  token: apiTokenSchema,
  secret: z.string().regex(API_TOKEN_PATTERN),
});

export type CreateApiTokenResult = z.infer<typeof createApiTokenResultSchema>;

/** `GET /api/tokens`: the person's tokens that are not revoked (expired ones included), newest first. */
export const apiTokenListSchema = z.object({ tokens: z.array(apiTokenSchema) });

export type ApiTokenList = z.infer<typeof apiTokenListSchema>;

/** `DELETE /api/tokens/{tokenId}`. */
export const apiTokenParamsSchema = z.object({ tokenId: z.uuid() });

export type ApiTokenParams = z.infer<typeof apiTokenParamsSchema>;
