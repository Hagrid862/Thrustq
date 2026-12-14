import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  API_TOKEN_MAX_ACTIVE,
  API_TOKEN_PATTERN,
  API_TOKEN_PREFIX,
  type ApiToken,
  type ApiTokenList,
  type ApiTokenScope,
  type CreateApiToken,
  type CreateApiTokenResult,
} from '@thrustq/shared';
import { and, count, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { Database, transaction } from '../database/database.js';
import { type ApiTokenRow, apiToken } from '../database/schema.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';

// Personal access tokens (epic #403): the session design again. A random opaque secret, only its SHA-256 stored.

/** At most this many tokens made per person and hour, so a script that loops can't fill the list. */
export const API_TOKEN_CREATE_LIMIT: RateLimit = { name: 'api_token_create:user', limit: 20, windowSeconds: 3600 };

/** `last_used_at` is written at most this often per token, so a busy script isn't a write on every request. */
const LAST_USED_AFTER = sql`interval '1 minute'`;

/** `tq_pat_` and 32 random bytes as base64url: 256 bits. */
export function createApiTokenSecret(): string {
  return `${API_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
}

/** SHA-256 of the whole token, prefix included. The token is long and random, so a plain hash is enough. */
export function hashApiToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** A valid token found by its secret. */
export interface ActiveApiToken {
  readonly tokenId: string;
  readonly userId: string;
  readonly scope: ApiTokenScope;
}

/** The row as the API shows it: no hash, dates as ISO strings. */
export function toApiToken(row: Omit<ApiTokenRow, 'tokenHash' | 'userId' | 'revokedAt'>): ApiToken {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Makes, lists, revokes and finds personal access tokens. `ApiTokenController` serves the person's own tokens (browser
 * session only, and a token's own metadata), `TokenActorResolver` calls `authenticate` with the bearer token of a
 * request.
 *
 * Nothing here logs or returns the secret after `create`, or the hash ever. The log says that a token was made or
 * revoked, by id.
 */
@Injectable()
export class ApiTokenService {
  private readonly logger = new Logger(ApiTokenService.name);

  constructor(
    private readonly database: Database,
    private readonly rateLimiter: RateLimiter,
  ) {}

  /**
   * A new token for `userId`. The secret is in the answer and nowhere else: it is not stored. A person has at most
   * `API_TOKEN_MAX_ACTIVE` tokens that are not revoked and not expired: the 21st is `409`.
   */
  async create(userId: string, input: CreateApiToken): Promise<CreateApiTokenResult> {
    await this.rateLimiter.enforce(API_TOKEN_CREATE_LIMIT, userId);
    const secret = createApiTokenSecret();
    const row = await transaction(this.database.db, async (tx) => {
      // Two requests of one person at once would both see 19 tokens: they queue here.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`api_token:${userId}`}, 0))`);
      const [active] = await tx
        .select({ count: count() })
        .from(apiToken)
        .where(and(eq(apiToken.userId, userId), isNull(apiToken.revokedAt), gt(apiToken.expiresAt, sql`now()`)));
      if ((active?.count ?? 0) >= API_TOKEN_MAX_ACTIVE) {
        throw new ConflictException(`You have ${API_TOKEN_MAX_ACTIVE} active tokens. Revoke one first.`);
      }
      const [created] = await tx
        .insert(apiToken)
        .values({
          userId,
          name: input.name,
          tokenHash: hashApiToken(secret),
          scope: input.scope,
          // The database clock, which `authenticate` compares with.
          expiresAt: sql`now() + make_interval(days => ${input.expiresInDays})`,
        })
        .returning();
      return created;
    });
    if (!row) throw new Error('The API token was not created');
    this.logger.log({ event: 'api_token_created', tokenId: row.id, userId, scope: row.scope });
    return { token: toApiToken(row), secret };
  }

  /** The token `tokenId` of `userId`: what `GET /api/tokens/self` tells a token about itself. */
  async find(userId: string, tokenId: string): Promise<ApiToken> {
    const [row] = await this.database.db
      .select()
      .from(apiToken)
      .where(and(eq(apiToken.id, tokenId), eq(apiToken.userId, userId)));
    if (!row) throw new NotFoundException('Token not found');
    return toApiToken(row);
  }

  /** The person's tokens that are not revoked, newest first. An expired one stays listed until it is cleaned up. */
  async list(userId: string): Promise<ApiTokenList> {
    const rows = await this.database.db
      .select()
      .from(apiToken)
      .where(and(eq(apiToken.userId, userId), isNull(apiToken.revokedAt)))
      .orderBy(desc(apiToken.createdAt), desc(apiToken.id));
    return { tokens: rows.map(toApiToken) };
  }

  /**
   * Revokes the person's token: it never works again. Revoking again is fine. Another person's token, or none, is
   * `404`, the same for both.
   */
  async revoke(userId: string, tokenId: string): Promise<ApiToken> {
    const mine = and(eq(apiToken.id, tokenId), eq(apiToken.userId, userId));
    const [revoked] = await this.database.db
      .update(apiToken)
      .set({ revokedAt: sql`now()` })
      .where(and(mine, isNull(apiToken.revokedAt)))
      .returning();
    if (revoked) {
      this.logger.log({ event: 'api_token_revoked', tokenId, userId });
      return toApiToken(revoked);
    }
    const [existing] = await this.database.db.select().from(apiToken).where(mine);
    if (!existing) throw new NotFoundException('Token not found');
    return toApiToken(existing);
  }

  /**
   * The valid token of `secret`, or null when there is none: malformed, unknown, revoked or expired, which no caller
   * can tell apart. A use writes `last_used_at`, at most once a minute.
   */
  async authenticate(secret: string | undefined): Promise<ActiveApiToken | null> {
    if (!secret || !API_TOKEN_PATTERN.test(secret)) return null;
    const db = this.database.db;
    const tokenHash = hashApiToken(secret);
    const valid = and(
      eq(apiToken.tokenHash, tokenHash),
      isNull(apiToken.revokedAt),
      gt(apiToken.expiresAt, sql`now()`),
    );

    const [current] = await db
      .select({
        tokenId: apiToken.id,
        userId: apiToken.userId,
        scope: apiToken.scope,
        storedHash: apiToken.tokenHash,
        stale: sql<boolean>`${apiToken.lastUsedAt} is null or ${apiToken.lastUsedAt} < now() - ${LAST_USED_AFTER}`,
      })
      .from(apiToken)
      .where(valid);
    // The index already matched the hash; comparing again in constant time keeps the check itself free of a timing
    // difference should the lookup ever change (a prefix search, a cache).
    if (!current || !timingSafeEqual(current.storedHash, tokenHash)) return null;
    const active = { tokenId: current.tokenId, userId: current.userId, scope: current.scope };
    if (!current.stale) return active;
    // The same conditions again, so a token revoked in between stays revoked.
    const [touched] = await db
      .update(apiToken)
      .set({ lastUsedAt: sql`now()` })
      .where(and(eq(apiToken.id, current.tokenId), valid))
      .returning({ id: apiToken.id });
    return touched ? active : null;
  }
}
