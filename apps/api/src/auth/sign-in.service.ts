import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { SIGN_IN_EXPIRES_IN_MINUTES, type SignInRequest, type SignInRequestResult } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config/config.js';
import { Database } from '../database/database.js';
import { signInRequest, user } from '../database/schema.js';
import { MailService } from '../mail/mail.service.js';
import { MailDeliveryError } from '../mail/mail-transport.js';
import { InvitedAddress } from './invited-address.js';
import { createSignInCode, createSignInToken, hashSignInToken, signInCodeHmac } from './sign-in-secrets.js';

/** Injection token of the HMAC key of sign-in codes (a `Buffer`). The confirmation (#81) uses the same one. */
export const SIGN_IN_CODE_KEY = Symbol('SignInCodeKey');

/** The web page the magic link opens (F1): it shows the "Sign in" button and sends the token from the fragment. */
export const SIGN_IN_CONFIRM_PATH = '/sign-in/confirm';

/**
 * Asks for a sign-in email (F1 step 2, D16, D17).
 *
 * An address may get one when it belongs to a user, when there is no user yet (the first user), when it is on the
 * allowlist, or when it holds an invitation. Every check runs for every address, so the four reasons take the same
 * path and the same time; the answer names none of them.
 */
@Injectable()
export class SignInService {
  private readonly logger = new Logger(SignInService.name);
  private readonly allowlist: ReadonlySet<string>;
  private readonly appUrl: string;

  constructor(
    private readonly database: Database,
    private readonly mail: MailService,
    private readonly invitedAddress: InvitedAddress,
    @Inject(SIGN_IN_CODE_KEY) private readonly codeKey: Buffer,
    @Inject(CONFIG) config: Config,
  ) {
    this.allowlist = new Set(config.SIGN_IN_ALLOWLIST);
    this.appUrl = config.PUBLIC_APP_URL;
  }

  /** `email` and `redirectPath` are already validated and normalised by `signInRequestSchema`. */
  async request({ email, redirectPath }: SignInRequest): Promise<SignInRequestResult> {
    // #172: the per-address and per-IP rate limits go here, before any other work.
    if (!(await this.mayRequest(email))) return { status: 'invite_only' };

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
      throw new ServiceUnavailableException('The sign-in email could not be sent. Try again.');
    }
    return { status: 'email_sent' };
  }

  private async mayRequest(email: string): Promise<boolean> {
    const db = this.database.db;
    // One query for both database rules, so a known address and the first user cost the same.
    const { rows } = await db.execute<{ known: boolean; first: boolean }>(
      sql`select exists(select 1 from ${user} where ${user.email} = ${email}) as known,
                 not exists(select 1 from ${user}) as first`,
    );
    const invited = await this.invitedAddress.isInvited(db, email);
    const allowlisted = this.allowlist.has(email);
    const [rules] = rows;
    return Boolean(rules?.known || rules?.first || allowlisted || invited);
  }
}
