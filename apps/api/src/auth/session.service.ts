import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { SESSION_LIFETIME_DAYS } from '@thrustq/shared';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { Database, type Transaction, transaction } from '../database/database.js';
import { SESSION_USER_AGENT_MAX_LENGTH, session } from '../database/schema.js';

// Sessions (ADR 0003): a random opaque token in a cookie, never a JWT. The database keeps only its SHA-256.

/** The shape of every session token: 32 random bytes as base64url. Anything else is refused before a query. */
export const SESSION_TOKEN_PATTERN = /^[\w-]{43}$/;

/** A use pushes `expires_at` forward at most this often, so a busy session isn't written on every request. */
const EXTEND_AFTER = sql`interval '1 hour'`;

const lifetime = sql`make_interval(days => ${SESSION_LIFETIME_DAYS})`;

/** 32 random bytes from `node:crypto`, as base64url: 256 bits. */
export function createSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SHA-256 of the token. The token is long and random, so a plain hash is enough. */
export function hashSessionToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** A new session: the token goes into the cookie and nowhere else. */
export interface NewSession {
  readonly token: string;
  readonly expiresAt: Date;
}

/** A valid session found by its token. */
export interface ActiveSession {
  readonly sessionId: string;
  readonly userId: string;
  readonly expiresAt: Date;
  /** True when this use pushed `expiresAt` forward: send the cookie again with the new lifetime. */
  readonly extended: boolean;
}

/**
 * Creates, finds and revokes sessions. `SessionActorResolver` calls `authenticate` with the cookie's token, and
 * sign-out calls `signOut`.
 */
@Injectable()
export class SessionService {
  constructor(private readonly database: Database) {}

  /** Starts a session for `userId`. Pass the transaction that signs the person in, so both commit together. */
  async create(tx: Transaction, userId: string, userAgent: string | undefined): Promise<NewSession> {
    const token = createSessionToken();
    const [row] = await tx
      .insert(session)
      .values({
        userId,
        tokenHash: hashSessionToken(token),
        // The database clock, which `authenticate` compares with.
        expiresAt: sql`now() + ${lifetime}`,
        userAgent: userAgent ? userAgent.slice(0, SESSION_USER_AGENT_MAX_LENGTH) : null,
      })
      .returning({ expiresAt: session.expiresAt });
    if (!row) throw new Error('The session was not created');
    return { token, expiresAt: row.expiresAt };
  }

  /**
   * The valid session of `token`, or null when there is none: unknown, revoked or expired. A use extends the session
   * to 30 days from now, at most once an hour.
   */
  async authenticate(token: string | undefined): Promise<ActiveSession | null> {
    if (!token || !SESSION_TOKEN_PATTERN.test(token)) return null;
    const db = this.database.db;
    const tokenHash = hashSessionToken(token);
    const valid = and(eq(session.tokenHash, tokenHash), isNull(session.revokedAt), gt(session.expiresAt, sql`now()`));

    // The common case: used within the hour, so nothing is written.
    const [current] = await db
      .select({
        sessionId: session.id,
        userId: session.userId,
        expiresAt: session.expiresAt,
        stale: sql<boolean>`${session.lastUsedAt} < now() - ${EXTEND_AFTER}`,
      })
      .from(session)
      .where(valid);
    if (!current) return null;
    if (!current.stale) {
      return { sessionId: current.sessionId, userId: current.userId, expiresAt: current.expiresAt, extended: false };
    }
    // The same conditions again, so a session revoked in between stays revoked.
    const [extended] = await db
      .update(session)
      .set({ lastUsedAt: sql`now()`, expiresAt: sql`now() + ${lifetime}` })
      .where(and(eq(session.id, current.sessionId), valid))
      .returning({ sessionId: session.id, userId: session.userId, expiresAt: session.expiresAt });
    return extended ? { ...extended, extended: true } : null;
  }

  /** Ends the session of `token`, if it is valid. A revoked session never works again. */
  async revokeToken(tx: Transaction, token: string | undefined): Promise<void> {
    if (!token || !SESSION_TOKEN_PATTERN.test(token)) return;
    await tx
      .update(session)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(session.tokenHash, hashSessionToken(token)), isNull(session.revokedAt)));
  }

  /** Sign-out (F21): ends the session of `token`, if it is valid. Nothing happens for no token or an unknown one. */
  async signOut(token: string | undefined): Promise<void> {
    if (!token || !SESSION_TOKEN_PATTERN.test(token)) return;
    await transaction(this.database.db, (tx) => this.revokeToken(tx, token));
  }

  /** Ends a session by its id. */
  async revoke(sessionId: string): Promise<void> {
    await this.database.db
      .update(session)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(session.id, sessionId), isNull(session.revokedAt)));
  }
}
