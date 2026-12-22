import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { SIGN_IN_EXPIRES_IN_MINUTES, type SignInRequest, type SignInRequestResult } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import { ipRateLimitSubject } from '../common/client-ip.js';
import { RateLimitedException } from '../common/errors.js';
import { CONFIG, type Config } from '../config/config.js';
import { Database } from '../database/database.js';
import { signInRequest, user } from '../database/schema.js';
import { MailService } from '../mail/mail.service.js';
import { MailDeliveryError } from '../mail/mail-transport.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { InvitedAddress } from './invited-address.js';
import { createSignInCode, createSignInToken, hashSignInToken, signInCodeHmac } from './sign-in-secrets.js';

/** Injection token of the HMAC key of sign-in codes (a `Buffer`). The confirmation (#81) uses the same one. */
export const SIGN_IN_CODE_KEY = Symbol('SignInCodeKey');

/** The web page the magic link opens (F1): it shows the "Sign in" button and sends the token from the fragment. */
export const SIGN_IN_CONFIRM_PATH = '/sign-in/confirm';

/** An address in a counter's key: a hash, never the address itself (data model, `rate_limit_counter`). */
export const emailSubject = (email: string) => createHash('sha256').update(email, 'utf8').digest('hex');

/**
 * Asks for a sign-in email (F1 step 2, D16, D17).
 *
 * An address may get one when it belongs to a user, when there is no user yet (the first user), when it is on the
 * allowlist, when it holds an email invitation, or when the request carries the token of a pending link invitation.
 * The address checks run for every address, so those reasons take the same path and the same time; the answer names
 * none of them.
 *
 * Rate limits (#172) come first, the same for every address, so a limited answer (429 `rate_limited`) says nothing
 * about the address either. They also protect a person's own request: once an address is limited, no request for it
 * is created, so the link and code already in their inbox keep working. Without them anyone could flood an inbox,
 * and void each email with the next one before it can be used.
 *
 * When the email is not accepted, the address's interval is given back, so the retry the answer asks for isn't
 * limited. The hourly address and IP limits keep the hit, so failures don't get around them.
 */
@Injectable()
export class SignInService {
  private readonly logger = new Logger(SignInService.name);
  private readonly allowlist: ReadonlySet<string>;
  private readonly appUrl: string;
  /** In the order they are checked. A request over one limit doesn't count against the ones after it. */
  private readonly ipLimit: RateLimit;
  private readonly intervalLimit: RateLimit | undefined;
  private readonly emailLimits: readonly RateLimit[];

  constructor(
    private readonly database: Database,
    private readonly rateLimiter: RateLimiter,
    private readonly mail: MailService,
    private readonly invitedAddress: InvitedAddress,
    @Inject(SIGN_IN_CODE_KEY) private readonly codeKey: Buffer,
    @Inject(CONFIG) config: Config,
  ) {
    this.allowlist = new Set(config.SIGN_IN_ALLOWLIST);
    this.appUrl = config.PUBLIC_APP_URL;
    this.ipLimit = {
      name: 'sign_in:ip',
      limit: config.SIGN_IN_IP_LIMIT,
      windowSeconds: config.SIGN_IN_IP_WINDOW_MINUTES * 60,
    };
    const interval = config.SIGN_IN_EMAIL_INTERVAL_SECONDS;
    // One email at a time: the next request for the address waits for the next window, so it can't void the last one
    // right away (except across a window boundary).
    this.intervalLimit =
      interval > 0 ? { name: 'sign_in:email_interval', limit: 1, windowSeconds: interval } : undefined;
    this.emailLimits = [
      ...(this.intervalLimit ? [this.intervalLimit] : []),
      {
        name: 'sign_in:email',
        limit: config.SIGN_IN_EMAIL_LIMIT,
        windowSeconds: config.SIGN_IN_EMAIL_WINDOW_MINUTES * 60,
      },
    ];
  }

  /**
   * `email`, `redirectPath` and `invitationToken` are already validated and normalised by `signInRequestSchema`. `ip`
   * is the client's address from `clientIp`.
   */
  async request(
    { email, redirectPath, invitationToken }: SignInRequest,
    ip: string | undefined,
  ): Promise<SignInRequestResult> {
    await this.enforceLimits(email, ip);
    // A valid link invitation lets the address in, and the request remembers it for the confirmation (D18).
    const linkInvitationId = invitationToken
      ? await this.invitedAddress.findLinkInvitation(this.database.db, invitationToken)
      : null;
    if (!(await this.mayRequest(email, linkInvitationId))) return { status: 'invite_only' };

    const token = createSignInToken();
    const code = createSignInCode();
    await this.database.transaction(async (tx) => {
      // Parallel requests for one address queue here, so exactly one request is left for it.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`sign_in_request:${email}`}, 0))`);
      // A new email invalidates the previous one (ADR 0003).
      await tx.delete(signInRequest).where(eq(signInRequest.email, email));
      await tx.insert(signInRequest).values({
        email,
        tokenHash: hashSignInToken(token),
        codeHmac: signInCodeHmac(this.codeKey, code),
        redirectPath: redirectPath ?? null,
        invitationId: linkInvitationId,
        // The database clock, which the confirmation compares with too.
        expiresAt: sql`now() + make_interval(mins => ${SIGN_IN_EXPIRES_IN_MINUTES})`,
      });
    });

    // Sent after the commit, never queued: a job would have to store the token and the code (ADR 0003).
    const link = new URL(SIGN_IN_CONFIRM_PATH, this.appUrl);
    // In the fragment, which browsers never send: no server, proxy or Referer header sees the token.
    link.hash = `token=${token}`;
    try {
      await this.mail.sendSignInEmail({
        to: email,
        link: link.href,
        code,
        expiresInMinutes: SIGN_IN_EXPIRES_IN_MINUTES,
      });
    } catch (error) {
      if (!(error instanceof MailDeliveryError)) throw error;
      // Its message is safe to log; the person asks for a new email (ADR 0003).
      this.logger.warn({ event: 'sign_in_email_not_sent', error: error.message });
      if (this.intervalLimit) await this.rateLimiter.reset(this.intervalLimit, emailSubject(email));
      throw new ServiceUnavailableException('The sign-in email could not be sent. Try again.');
    }
    return { status: 'email_sent' };
  }

  /** Throws `RateLimitedException` at the first limit the request is over. */
  private async enforceLimits(email: string, ip: string | undefined): Promise<void> {
    const emailHash = emailSubject(email);
    const checks: [RateLimit, string][] = [
      // Without an address (a socket already closed), all such requests share one counter.
      [this.ipLimit, ip === undefined ? 'unknown' : ipRateLimitSubject(ip)],
      ...this.emailLimits.map((limit): [RateLimit, string] => [limit, emailHash]),
    ];
    for (const [limit, subject] of checks) {
      const result = await this.rateLimiter.hit(limit, subject);
      if (!result.allowed) {
        // The limit's name only: no address, no IP.
        this.logger.warn({ event: 'sign_in_rate_limited', limit: limit.name });
        throw new RateLimitedException(result.retryAfterSeconds);
      }
    }
  }

  private async mayRequest(email: string, linkInvitationId: string | null): Promise<boolean> {
    const db = this.database.db;
    // One query for both database rules, so a known address and the first user cost the same.
    const { rows } = await db.execute<{ known: boolean; first: boolean }>(
      sql`select exists(select 1 from ${user} where ${user.email} = ${email}) as known,
                 not exists(select 1 from ${user}) as first`,
    );
    const invited = await this.invitedAddress.isInvited(db, email);
    const allowlisted = this.allowlist.has(email);
    const [rules] = rows;
    return Boolean(rules?.known || rules?.first || allowlisted || invited || linkInvitationId !== null);
  }
}
