import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { SESSION_LIFETIME_DAYS, SESSION_MAX_AGE_DAYS } from '@thrustq/shared';
import { and, desc, eq, gt, isNull, type SQL, sql } from 'drizzle-orm';
import { type Client, Database, type Transaction, transaction } from '../database/database.js';
import { SESSION_USER_AGENT_MAX_LENGTH, session, user } from '../database/schema.js';

// Sessions (ADR 0003): a random opaque token in a cookie, never a JWT. The database keeps only its SHA-256.

/** The shape of every session token: 32 random bytes as base64url. Anything else is refused before a query. */
export const SESSION_TOKEN_PATTERN = /^[\w-]{43}$/;

/** A use pushes `expires_at` forward at most this often, so a busy session isn't written on every request. */
const EXTEND_AFTER = sql`interval '1 hour'`;

/** The longest list of sessions answered. A person has a handful. */
export const SESSION_LIST_LIMIT = 200;

const lifetime = sql`make_interval(days => ${SESSION_LIFETIME_DAYS})`;

/** The absolute end of a session (P19): no use can push it past `created_at` plus this. */
const maxAge = sql`make_interval(days => ${SESSION_MAX_AGE_DAYS})`;

/** A session that still works: not revoked, not expired and not older than the absolute limit, whatever its use (P19). */
export const stillValid = (): SQL =>
  and(
    isNull(session.revokedAt),
    gt(session.expiresAt, sql`now()`),
    // The absolute end, whatever `expires_at` says and however recently the session was used.
    gt(session.createdAt, sql`now() - ${maxAge}`),
  ) as SQL;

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
   * The valid session of `token`, or null when there is none: unknown, revoked, expired or older than 90 days (P19).
   * A use extends the session to 30 days from now, at most once an hour, and never past 90 days after it was created.
   */
  async authenticate(token: string | undefined): Promise<ActiveSession | null> {
    if (!token || !SESSION_TOKEN_PATTERN.test(token)) return null;
    const db = this.database.db;
    const tokenHash = hashSessionToken(token);
    const valid = and(eq(session.tokenHash, tokenHash), stillValid());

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
      .set({ lastUsedAt: sql`now()`, expiresAt: sql`least(now() + ${lifetime}, ${session.createdAt} + ${maxAge})` })
      .where(and(eq(session.id, current.sessionId), valid))
      .returning({ sessionId: session.id, userId: session.userId, expiresAt: session.expiresAt });
    return extended ? { ...extended, extended: true } : null;
  }

  /** Whose the valid session of `token` is, or null when there is none. Looking doesn't extend it. */
  async account(client: Client, token: string | undefined): Promise<{ userId: string; email: string } | null> {
    if (!token || !SESSION_TOKEN_PATTERN.test(token)) return null;
    const [row] = await client
      .select({ userId: user.id, email: user.email })
      .from(session)
      .innerJoin(user, eq(user.id, session.userId))
      .where(and(eq(session.tokenHash, hashSessionToken(token)), stillValid()));
    return row ?? null;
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

  /**
   * The open sessions of `userId`, the one of `currentToken` first, then the most recently used. Never a token or its
   * hash: the hash is only compared, in the database, to say which row is the request's own.
   */
  async list(userId: string, currentToken: string | undefined) {
    // With no token the hash of an empty one stands in, which no session has.
    const isCurrent = sql<boolean>`${session.tokenHash} = ${hashSessionToken(currentToken ?? '')}`;
    return this.database.db
      .select({
        id: session.id,
        userAgent: session.userAgent,
        createdAt: session.createdAt,
        lastUsedAt: session.lastUsedAt,
        expiresAt: session.expiresAt,
        current: isCurrent,
      })
      .from(session)
      .where(and(eq(session.userId, userId), stillValid()))
      .orderBy(desc(isCurrent), desc(session.lastUsedAt), desc(session.id))
      .limit(SESSION_LIST_LIMIT);
  }

  /**
   * Ends one session of `userId`. Null when the person has no session of that id (another person's answers the same);
   * ending one that is over already is fine. `current` says it was the session of `currentToken`.
   */
  async revokeOwn(
    userId: string,
    sessionId: string,
    currentToken: string | undefined,
  ): Promise<{ current: boolean } | null> {
    const [found] = await this.database.db
      .update(session)
      // Kept as it was when it is revoked already.
      .set({ revokedAt: sql`coalesce(${session.revokedAt}, now())` })
      .where(and(eq(session.id, sessionId), eq(session.userId, userId)))
      .returning({ tokenHash: session.tokenHash });
    if (!found) return null;
    return { current: currentToken !== undefined && hashSessionToken(currentToken).equals(found.tokenHash) };
  }

  /** "Sign out everywhere": ends every session of `userId`, the one asking included. API tokens are not sessions. */
  async revokeAll(userId: string): Promise<void> {
    await this.database.db
      .update(session)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(session.userId, userId), isNull(session.revokedAt)));
  }

  /** Ends a session by its id. */
  async revoke(sessionId: string): Promise<void> {
    await this.database.db
      .update(session)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(session.id, sessionId), isNull(session.revokedAt)));
  }
}
