import { emailSchema } from '@thrustq/shared';
import { z } from 'zod';

// Empty values (`DATABASE_URL=` in .env) count as not set.
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

// The two forms Resend accepts: a bare address, or `Name <address>`.
const isSender = (value: string) => z.email().safeParse(/^[^<>\r\n]*<([^<>]*)>$/.exec(value)?.[1] ?? value).success;

/** The development value in .env.example. Production refuses it, so a copied example file can't go live. */
export const EXAMPLE_SIGN_IN_CODE_SECRET = 'development-only-not-a-secret-0123456789abcdef';

// A comma-separated list of addresses; empty entries (a trailing comma) are ignored.
const emailList = z
  .string()
  .transform((value) => value.split(',').filter((entry) => entry.trim() !== ''))
  .pipe(z.array(emailSchema));

// A whole number from the environment, within bounds.
const whole = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const envSchema = z.object({
  NODE_ENV: optional(z.enum(['development', 'test', 'production'])).default('development'),
  PORT: optional(z.coerce.number().int().min(1).max(65535)).default(3001),
  DATABASE_URL: optional(z.url({ protocol: /^postgres(ql)?$/ })),
  LOG_LEVEL: optional(z.enum(['debug', 'info', 'warn', 'error'])).default('info'),
  // Defaults to `resend` in production and `local` elsewhere (see `loadConfig`).
  MAIL_TRANSPORT: optional(z.enum(['resend', 'local'])),
  // It goes into an HTTP header: `fetch` rejects a line break there with an error that quotes the whole value.
  RESEND_API_KEY: optional(z.string().regex(/^[!-~]+$/, 'Must not contain spaces or line breaks')),
  EMAIL_FROM: optional(z.string().refine(isSender, 'Must be an address or "Name <address>"')),
  // Where people open the web app. Links in emails point here. Required in production, where it must be https.
  PUBLIC_APP_URL: optional(
    z.url({ protocol: /^https?$/ }).refine((value) => {
      const url = URL.parse(value);
      return url?.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
    }, 'Must be an origin, like https://thrustq.example.com'),
  ),
  // The HMAC key of sign-in codes. Required in production; elsewhere a random key per process is used.
  SIGN_IN_CODE_SECRET: optional(z.string().regex(/^[!-~]{32,}$/, 'Must be at least 32 characters, without spaces')),
  // D17: addresses that may sign in (and create a workspace) without an account or an invitation.
  SIGN_IN_ALLOWLIST: optional(emailList).default([]),
  // Tests only, until sessions exist (#82): `1` lets the `x-test-user-id` header name the person. Only the vitest
  // setup sets it (vitest.config.ts), and it is refused unless NODE_ENV is `test`, so a deployed environment that
  // has `NODE_ENV=test` by mistake still can't be impersonated.
  ALLOW_TEST_ACTOR: optional(z.literal('1')).transform((value) => value === '1'),
  // Rate limits of sign-in requests (docs/guides/setup.md, Sign-in). Each one counts in fixed windows.
  // Requests for one address per window, whatever the address (an account, invite-only or unknown).
  SIGN_IN_EMAIL_LIMIT: optional(whole(1, 1000)).default(5),
  SIGN_IN_EMAIL_WINDOW_MINUTES: optional(whole(1, 1440)).default(60),
  // At most one request for one address in each window of this many seconds; 0 turns it off.
  SIGN_IN_EMAIL_INTERVAL_SECONDS: optional(whole(0, 3600)).default(60),
  // Requests from one IPv4 address, or one IPv6 /64, per window.
  SIGN_IN_IP_LIMIT: optional(whole(1, 100_000)).default(30),
  SIGN_IN_IP_WINDOW_MINUTES: optional(whole(1, 1440)).default(60),
  // Confirmations (link or code) from one IPv4 address, or one IPv6 /64, per window of SIGN_IN_IP_WINDOW_MINUTES.
  SIGN_IN_CONFIRM_IP_LIMIT: optional(whole(1, 100_000)).default(60),
  // How many addresses at the end of X-Forwarded-For were written by proxies we trust. 0 ignores the header and uses
  // the connection's address. Required in production (Railway: 1). See common/client-ip.ts.
  TRUSTED_PROXY_HOPS: optional(whole(0, 10)).default(0),
});

/** The validated environment. Read it through the `CONFIG` provider, never from `process.env`. */
export type Config = Omit<z.infer<typeof envSchema>, 'MAIL_TRANSPORT' | 'PUBLIC_APP_URL'> & {
  MAIL_TRANSPORT: 'resend' | 'local';
  /** An origin without a trailing slash, e.g. `https://thrustq.example.com`. */
  PUBLIC_APP_URL: string;
};

const DEVELOPMENT_APP_URL = 'http://localhost:3000';

/** Injection token of the `Config`. */
export const CONFIG = Symbol('Config');

/**
 * Validates the environment. Throws one error that lists every bad variable.
 * The message names variables, never their values, which may be secrets.
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = envSchema.safeParse(env);
  const problems = (result.error?.issues ?? []).map((issue) => `- ${issue.path.join('.')}: ${issue.message}`);
  const production = env.NODE_ENV === 'production';
  if (production && !env.DATABASE_URL) problems.push('- DATABASE_URL: Required in production');
  // The local transport writes sign-in links and codes to the log, so production never runs it.
  if (production && env.MAIL_TRANSPORT === 'local') {
    problems.push('- MAIL_TRANSPORT: The local transport is not allowed in production');
  }
  if (production || env.MAIL_TRANSPORT === 'resend') {
    const when = production ? 'in production' : 'with the resend transport';
    for (const name of ['RESEND_API_KEY', 'EMAIL_FROM']) {
      if (!env[name]) problems.push(`- ${name}: Required ${when}`);
    }
  }
  if (env.ALLOW_TEST_ACTOR && env.NODE_ENV !== 'test') {
    problems.push('- ALLOW_TEST_ACTOR: Only allowed with NODE_ENV=test');
  }
  if (production) {
    // Required so the deploy says how the client's address arrives: a wrong value either trusts a header anyone can
    // write, or counts every person as the proxy's one address.
    for (const name of ['PUBLIC_APP_URL', 'SIGN_IN_CODE_SECRET', 'TRUSTED_PROXY_HOPS']) {
      if (!env[name]) problems.push(`- ${name}: Required in production`);
    }
    // The sign-in link carries a token, so it never goes out over plain http.
    if (URL.parse(env.PUBLIC_APP_URL ?? '')?.protocol === 'http:') {
      problems.push('- PUBLIC_APP_URL: Must use https in production');
    }
    if (env.SIGN_IN_CODE_SECRET === EXAMPLE_SIGN_IN_CODE_SECRET) {
      problems.push('- SIGN_IN_CODE_SECRET: The example value is not allowed in production');
    }
  }
  if (result.success && problems.length === 0) {
    return {
      ...result.data,
      MAIL_TRANSPORT: result.data.MAIL_TRANSPORT ?? (production ? 'resend' : 'local'),
      PUBLIC_APP_URL: new URL(result.data.PUBLIC_APP_URL ?? DEVELOPMENT_APP_URL).origin,
    };
  }
  throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
}
