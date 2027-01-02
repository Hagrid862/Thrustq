import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  SIGN_IN_MAX_CODE_ATTEMPTS,
  type SignInConfirm,
  type SignInConfirmResult,
  type SignInLink,
  type SignInLinkResult,
} from '@thrustq/shared';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { ipRateLimitSubject } from '../common/client-ip.js';
import { RateLimitedException } from '../common/errors.js';
import { CONFIG, type Config } from '../config/config.js';
import { type Client, Database, type Transaction } from '../database/database.js';
import { signInRequest, user } from '../database/schema.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { InvitedAddress } from './invited-address.js';
import { type NewSession, SessionService } from './session.service.js';
import { emailSubject, SIGN_IN_CODE_KEY } from './sign-in.service.js';
import { hashSignInToken, sameDigest, signInCodeHmac } from './sign-in-secrets.js';

/** What a confirmation did: the answer, and the session to put in the cookie when it signed someone in. */
export interface SignInConfirmOutcome {
  readonly result: SignInConfirmResult;
  readonly session?: NewSession;
}

type Consumed = { email: string; redirectPath: string | null; invitationId: string | null };
type Refused = Exclude<SignInConfirmResult['status'], 'signed_in' | 'invite_only' | 'other_account'>;

/**
 * Wrong codes of one address in a day (a fixed window, from midnight UTC), over all its emails: after them no code of
 * that address is taken until the window ends. The link is not affected.
 */
const WRONG_CODE_LIMIT: RateLimit = { name: 'sign_in_code:email', limit: 20, windowSeconds: 86_400 };

/** Every new user is created under this lock, so "no user yet" (the first user, D17) is true for one of them only. */
const NEW_USER_LOCK = sql`select pg_advisory_xact_lock(hashtextextended('sign_in:new_user', 0))`;

/**
 * Uses a sign-in email and starts a session (F1, D16, ADR 0003).
 *
 * Using the request, finding or creating the user and creating the session are one transaction, and the request is
 * used by one conditional update (`consumed_at is null and expires_at > now() and attempts < 5`), so of any number of
 * parallel attempts with one email exactly one signs in, and the link and the code stop working together.
 *
 * The code path locks the request's row first. Each code then waits for the one before it, so parallel
 * requests still get only `SIGN_IN_MAX_CODE_ATTEMPTS` wrong codes before the request is used up. New emails don't
 * reset the count of `WRONG_CODE_LIMIT`, which is per address: over it a code is answered `expired` and counted
 * nowhere, so the request stays usable by its link.
 *
 * A link is opened from a message anyone can send, so it never replaces the session of another account by itself: the
 * page says whose link it is (`describeLink`), and `confirm` answers `other_account` and uses nothing up until
 * `switchAccount` says the person chose to. The code needs no such step: the person typed the address themselves.
 *
 * May the address still sign in? The sign-in request checked it, but things change in 15 minutes: an existing user
 * always may, and a new one only if the address is allowlisted or invited, or if there is still no user at all. New
 * users are created one at a time, so two people who both asked while there was no user can't both become the first.
 */
@Injectable()
export class SignInConfirmService {
  private readonly logger = new Logger(SignInConfirmService.name);
  private readonly allowlist: ReadonlySet<string>;
  private readonly ipLimit: RateLimit;
  private readonly linkLimit: RateLimit;

  constructor(
    private readonly database: Database,
    private readonly rateLimiter: RateLimiter,
    private readonly sessions: SessionService,
    private readonly invitedAddress: InvitedAddress,
    @Inject(SIGN_IN_CODE_KEY) private readonly codeKey: Buffer,
    @Inject(CONFIG) config: Config,
  ) {
    this.allowlist = new Set(config.SIGN_IN_ALLOWLIST);
    this.ipLimit = {
      name: 'sign_in_confirm:ip',
      limit: config.SIGN_IN_CONFIRM_IP_LIMIT,
      windowSeconds: config.SIGN_IN_IP_WINDOW_MINUTES * 60,
    };
    // Counted apart, so that looking at a link never takes one of the confirmations.
    this.linkLimit = { ...this.ipLimit, name: 'sign_in_link:ip' };
  }

  /** Whose link `input.token` is, and which other account the browser is signed in to. Changes nothing. */
  async describeLink(
    input: SignInLink,
    context: { ip: string | undefined; previousToken: string | undefined },
  ): Promise<SignInLinkResult> {
    await this.enforceLimit(this.linkLimit, context.ip);
    const email = await this.linkAddress(this.database.db, input.token);
    if (email === null) return { status: 'expired' };
    const current = await this.sessions.account(this.database.db, context.previousToken);
    return { status: 'valid', email, signedInAs: current && current.email !== email ? current.email : null };
  }

  /**
   * `input` is validated by `signInConfirmSchema`. `previousToken` is the session cookie the browser already has, if
   * any: signing in replaces that session.
   */
  async confirm(
    input: SignInConfirm,
    context: { ip: string | undefined; userAgent: string | undefined; previousToken: string | undefined },
  ): Promise<SignInConfirmOutcome> {
    await this.enforceLimit(this.ipLimit, context.ip);
    const method = 'token' in input ? 'link' : 'code';

    const outcome = await this.database.transaction(async (tx): Promise<SignInConfirmOutcome> => {
      if ('token' in input && !input.switchAccount) {
        const other = await this.otherAccount(tx, input.token, context.previousToken);
        if (other) return { result: { status: 'other_account', ...other } };
      }
      const consumed =
        'token' in input ? await this.consumeByToken(tx, input.token) : await this.consumeByCode(tx, input);
      if (typeof consumed === 'string') return { result: { status: consumed } };

      const userId = await this.userFor(tx, consumed.email, consumed.invitationId);
      // The request stays used: the email can't be tried again.
      if (!userId) return { result: { status: 'invite_only' } };

      await this.sessions.revokeToken(tx, context.previousToken);
      const session = await this.sessions.create(tx, userId, context.userAgent);
      return { result: { status: 'signed_in', redirectPath: consumed.redirectPath }, session };
    });
    // The method and the answer only: no address, token or code.
    this.logger.log({ event: 'sign_in_confirm', method, status: outcome.result.status });
    return outcome;
  }

  private async enforceLimit(limit: RateLimit, ip: string | undefined): Promise<void> {
    const subject = ip === undefined ? 'unknown' : ipRateLimitSubject(ip);
    const limited = await this.rateLimiter.hit(limit, subject);
    if (!limited.allowed) {
      this.logger.warn({ event: 'sign_in_rate_limited', limit: limit.name });
      throw new RateLimitedException(limited.retryAfterSeconds);
    }
  }

  /** The address of a link that still works, or null. */
  private async linkAddress(client: Client, token: string): Promise<string | null> {
    const [row] = await client
      .select({ email: signInRequest.email })
      .from(signInRequest)
      .where(and(eq(signInRequest.tokenHash, hashSignInToken(token)), ...this.usable()));
    return row?.email ?? null;
  }

  /** Both addresses when the link works and the session is another account's; otherwise null. */
  private async otherAccount(tx: Transaction, token: string, sessionToken: string | undefined) {
    const current = await this.sessions.account(tx, sessionToken);
    if (!current) return null;
    const email = await this.linkAddress(tx, token);
    return email === null || email === current.email ? null : { email, signedInAs: current.email };
  }

  /** The link: one conditional update by the token's hash. */
  private async consumeByToken(tx: Transaction, token: string): Promise<Consumed | Refused> {
    const [row] = await tx
      .update(signInRequest)
      .set({ consumedAt: sql`now()` })
      .where(and(eq(signInRequest.tokenHash, hashSignInToken(token)), ...this.usable()))
      .returning({
        email: signInRequest.email,
        redirectPath: signInRequest.redirectPath,
        invitationId: signInRequest.invitationId,
      });
    return row ?? 'expired';
  }

  /** The code: the row is locked, then either one more wrong attempt is counted or the request is used. */
  private async consumeByCode(tx: Transaction, input: { email: string; code: string }): Promise<Consumed | Refused> {
    // Computed whether or not there is a request, so the time doesn't tell.
    const codeHmac = signInCodeHmac(this.codeKey, input.code);
    // At most one request per address (a new one deletes the old), so this is that one.
    const [row] = await tx
      .select({ id: signInRequest.id, codeHmac: signInRequest.codeHmac })
      .from(signInRequest)
      .where(and(eq(signInRequest.email, input.email), ...this.usable()))
      .for('update');
    if (!row) return 'expired';

    // Read and counted under the row's lock, so parallel requests are counted exactly.
    const subject = emailSubject(input.email);
    if (await this.rateLimiter.isUsedUp(WRONG_CODE_LIMIT, subject, tx)) return 'expired';

    if (!sameDigest(codeHmac, row.codeHmac)) {
      await this.rateLimiter.hit(WRONG_CODE_LIMIT, subject, tx);
      const [counted] = await tx
        .update(signInRequest)
        .set({ attempts: sql`${signInRequest.attempts} + 1` })
        .where(eq(signInRequest.id, row.id))
        .returning({ attempts: signInRequest.attempts });
      // The last allowed wrong code uses the request up, so say so now rather than on the next try.
      return (counted?.attempts ?? SIGN_IN_MAX_CODE_ATTEMPTS) >= SIGN_IN_MAX_CODE_ATTEMPTS ? 'expired' : 'wrong_code';
    }

    const [consumed] = await tx
      .update(signInRequest)
      .set({ consumedAt: sql`now()` })
      .where(and(eq(signInRequest.id, row.id), ...this.usable()))
      .returning({
        email: signInRequest.email,
        redirectPath: signInRequest.redirectPath,
        invitationId: signInRequest.invitationId,
      });
    return consumed ?? 'expired';
  }

  /** Not used, not expired (by the database clock, which set the expiry), not used up by wrong codes. */
  private usable() {
    return [
      isNull(signInRequest.consumedAt),
      gt(signInRequest.expiresAt, sql`now()`),
      lt(signInRequest.attempts, SIGN_IN_MAX_CODE_ATTEMPTS),
    ];
  }

  /** The user of `email`, created at the first sign-in when the address may sign in; null when it may not. */
  private async userFor(tx: Transaction, email: string, linkInvitationId: string | null): Promise<string | null> {
    const existing = await this.findUser(tx, email);
    if (existing) return existing;

    await tx.execute(NEW_USER_LOCK);
    // Read after the lock: a user created by a sign-in that held it before is visible now.
    const { rows } = await tx.execute<{ first: boolean }>(sql`select not exists(select 1 from ${user}) as first`);
    const first = rows[0]?.first === true;
    // The link invitation the request came with must still be pending: a revoked or used link lets nobody in.
    const may =
      first ||
      this.allowlist.has(email) ||
      (await this.invitedAddress.isInvited(tx, email)) ||
      (linkInvitationId !== null && (await this.invitedAddress.isLinkInvitationPending(tx, linkInvitationId)));
    if (!may) return null;

    const [created] = await tx
      .insert(user)
      .values({ email })
      .onConflictDoNothing({ target: user.email })
      .returning({ id: user.id });
    return created?.id ?? (await this.findUser(tx, email));
  }

  private async findUser(tx: Transaction, email: string): Promise<string | null> {
    const [row] = await tx.select({ id: user.id }).from(user).where(eq(user.email, email));
    return row?.id ?? null;
  }
}
