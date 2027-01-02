import { emailSchema } from '@thrustq/shared';
import { CronExpressionParser } from 'cron-parser';
import { z } from 'zod';
import { apnsKey } from '../push/apns.js';
import { fcmAccount } from '../push/fcm.js';
import { vapidKeys } from '../push/web-push.js';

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

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether pg-boss can schedule `value`: it reads cron with the same parser and options (`strict: false`), and a
 * value it refuses (`61 * * * *`, `0 0 32 * *`) would otherwise crash the start with a stack trace from inside
 * pg-boss. Returns the parser's reason when it is not valid.
 */
function cronProblem(value: string): string | null {
  try {
    CronExpressionParser.parse(value, { tz: 'UTC', strict: false });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : 'Not a cron expression';
  }
}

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
  // The GitHub App (docs/guides/github-app.md) is off unless this is `on`: its routes, the webhook included, answer
  // 404 and its job does nothing.
  GITHUB_APP: optional(z.enum(['on', 'off'])).default('off'),
  // Where the GitHub App talks to GitHub (docs/guides/github-app.md). Change them only for GitHub Enterprise Server.
  GITHUB_API_URL: optional(z.url({ protocol: /^https?$/ })).default('https://api.github.com'),
  GITHUB_WEB_URL: optional(z.url({ protocol: /^https?$/ })).default('https://github.com'),
  // The HMAC key of sign-in codes. Required in production; elsewhere a random key per process is used.
  SIGN_IN_CODE_SECRET: optional(z.string().regex(/^[!-~]{32,}$/, 'Must be at least 32 characters, without spaces')),
  // D17: addresses that may sign in (and create a workspace) without an account or an invitation.
  SIGN_IN_ALLOWLIST: optional(emailList).default([]),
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
  // Requests per minute of one signed-in person over every signed-in route (P19), for the cookie and, apart, for tokens.
  PERSON_REQUEST_LIMIT: optional(whole(1, 1_000_000)).default(600),
  // First syncs (a pull with no cursor) built at once: each takes memory and a database connection (#616).
  FIRST_SYNC_CONCURRENCY: optional(whole(1, 20)).default(2),
  // How long one waits for its turn before `503`. The web's proxy gives up on the API after 30 s.
  FIRST_SYNC_WAIT_SECONDS: optional(whole(0, 25)).default(15),
  // The one header the proxy in front of us writes the client's address in (Railway's edge: x-real-ip). Set,
  // X-Forwarded-For is never read. See common/client-ip.ts.
  TRUSTED_CLIENT_IP_HEADER: optional(
    z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]{1,64}$/, 'Must be the name of a header, like x-real-ip')
      .refine((name) => name !== 'x-forwarded-for', 'X-Forwarded-For is a list: use TRUSTED_PROXY_HOPS for it'),
  ),
  // For a proxy that only appends to X-Forwarded-For: how many addresses at its end were written by proxies we trust.
  // 0 ignores the header and uses the connection's address. Production sets this or TRUSTED_CLIENT_IP_HEADER.
  TRUSTED_PROXY_HOPS: optional(whole(0, 10)).default(0),
  // Background jobs (docs/guides/setup.md, Background jobs). `on` runs pg-boss's worker and schedules in this process;
  // defaults to `on`, and to `off` when NODE_ENV is test, where only the job tests start it. With `off` nothing can be
  // enqueued.
  JOBS_RUNNER: optional(z.enum(['on', 'off'])),
  // How long a stopping API lets running jobs finish before it
  // fails them for a retry; keep it below the host's grace period after SIGTERM (Railway: RAILWAY_DEPLOYMENT_DRAINING_SECONDS, 30).
  JOBS_STOP_TIMEOUT_SECONDS: optional(whole(1, 600)).default(25),
  // When the cleanup of expired rows runs: five cron fields, read in CLEANUP_TIME_ZONE. Hourly by default.
  CLEANUP_CRON: optional(
    z
      .string()
      .trim()
      .regex(/^\S+( \S+){4}$/, 'Must be five cron fields, like "0 * * * *"')
      .superRefine((value, context) => {
        const problem = cronProblem(value);
        if (problem) context.addIssue({ code: 'custom', message: `Must be a valid cron expression: ${problem}` });
      }),
  ).default('0 * * * *'),
  CLEANUP_TIME_ZONE: optional(z.string().refine(isTimeZone, 'Must be an IANA time zone, like UTC')).default('UTC'),
  // Attached files (#701, docs/guides/setup.md, Attachments). The most one workspace may keep, in megabytes.
  ATTACHMENT_WORKSPACE_LIMIT_MB: optional(whole(1, 10_000_000)).default(1024),
  // An S3-compatible bucket for new files. Unset: they are kept in the database. The endpoint, bucket and both keys
  // are set together (see `loadConfig`).
  S3_ENDPOINT: optional(z.url({ protocol: /^https?$/ })),
  S3_BUCKET: optional(z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'Must be a bucket name')),
  S3_REGION: optional(z.string().regex(/^[a-z0-9-]{1,40}$/, 'Must be a region name, like auto or eu-central-1')),
  S3_ACCESS_KEY_ID: optional(z.string().regex(/^[!-~]+$/, 'Must not contain spaces or line breaks')),
  S3_SECRET_ACCESS_KEY: optional(z.string().regex(/^[!-~]+$/, 'Must not contain spaces or line breaks')),
  // Error tracking (docs/guides/monitoring.md). Unset: nothing is sent.
  SENTRY_DSN: optional(z.url({ protocol: /^https$/ })),
  // Web push (docs/guides/setup.md, Web push). Both keys unset: push is off. `VAPID_SUBJECT` defaults to
  // PUBLIC_APP_URL.
  VAPID_PUBLIC_KEY: optional(z.string().trim()),
  VAPID_PRIVATE_KEY: optional(z.string().trim()),
  VAPID_SUBJECT: optional(z.string().regex(/^(mailto:|https:\/\/)\S+$/, 'Must start with mailto: or https://')),
  // Push to the mobile app (docs/guides/setup.md, Mobile push). All unset: nothing is sent to a device. iOS needs an
  // APNs token signing key (the `.p8` file's text) with its id and the team's; Android a Firebase service account's
  // JSON, as it is or base64. Either works without the other.
  APNS_PRIVATE_KEY: optional(z.string()),
  APNS_KEY_ID: optional(
    z
      .string()
      .trim()
      .regex(/^[A-Z0-9]{10}$/, 'Must be the 10 characters Apple shows'),
  ),
  APNS_TEAM_ID: optional(
    z
      .string()
      .trim()
      .regex(/^[A-Z0-9]{10}$/, 'Must be the 10 characters Apple shows'),
  ),
  // Defaults to the bundle identifier of `apps/mobile`.
  APNS_BUNDLE_ID: optional(
    z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9.-]+$/, 'Must be a bundle identifier'),
  ),
  FCM_SERVICE_ACCOUNT: optional(z.string()),
  // Both set by Railway; they name the release and the environment of an error.
  RAILWAY_GIT_COMMIT_SHA: optional(z.string()),
  RAILWAY_ENVIRONMENT_NAME: optional(z.string()),
});

/** The validated environment. Read it through the `CONFIG` provider, never from `process.env`. */
export type Config = Omit<z.infer<typeof envSchema>, 'MAIL_TRANSPORT' | 'PUBLIC_APP_URL' | 'JOBS_RUNNER'> & {
  MAIL_TRANSPORT: 'resend' | 'local';
  JOBS_RUNNER: 'on' | 'off';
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
  if (production) {
    // Required so the deploy says how the client's address arrives: a wrong value either trusts a header anyone can
    // write, or counts every person as the proxy's one address.
    for (const name of ['PUBLIC_APP_URL', 'SIGN_IN_CODE_SECRET']) {
      if (!env[name]) problems.push(`- ${name}: Required in production`);
    }
    if (!env.TRUSTED_CLIENT_IP_HEADER && !env.TRUSTED_PROXY_HOPS) {
      problems.push('- TRUSTED_CLIENT_IP_HEADER or TRUSTED_PROXY_HOPS: Required in production');
    }
    // The sign-in link carries a token, so it never goes out over plain http.
    if (URL.parse(env.PUBLIC_APP_URL ?? '')?.protocol === 'http:') {
      problems.push('- PUBLIC_APP_URL: Must use https in production');
    }
    // The app's keys and tokens go to these.
    for (const name of ['GITHUB_API_URL', 'GITHUB_WEB_URL']) {
      if (URL.parse(env[name] ?? '')?.protocol === 'http:') problems.push(`- ${name}: Must use https in production`);
    }
    if (env.SIGN_IN_CODE_SECRET === EXAMPLE_SIGN_IN_CODE_SECRET) {
      problems.push('- SIGN_IN_CODE_SECRET: The example value is not allowed in production');
    }
  }
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = env;
  if (publicKey || privateKey) {
    // Half a pair, or two halves of different pairs, would turn push on and then fail every message.
    if (!publicKey || !privateKey) {
      problems.push('- VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY: Set both, or neither to leave web push off');
    } else if (!vapidKeys(publicKey.trim(), privateKey.trim(), 'mailto:check@invalid')) {
      problems.push('- VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY: Must be one P-256 key pair, base64url');
    }
  }
  const apple = ['APNS_PRIVATE_KEY', 'APNS_KEY_ID', 'APNS_TEAM_ID'];
  if (apple.some((name) => env[name])) {
    for (const name of apple) {
      if (!env[name])
        problems.push(`- ${name}: Required with the other APNS_ variables, or set none to leave iOS push off`);
    }
    if (env.APNS_PRIVATE_KEY && !apnsKey(env.APNS_PRIVATE_KEY, '', '', '')) {
      problems.push('- APNS_PRIVATE_KEY: Must be the text of a .p8 key file (a P-256 private key)');
    }
  }
  if (env.FCM_SERVICE_ACCOUNT && !fcmAccount(env.FCM_SERVICE_ACCOUNT)) {
    problems.push('- FCM_SERVICE_ACCOUNT: Must be the JSON of a Firebase service account key, or base64 of it');
  }
  const bucket = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'];
  // A half-set bucket would quietly keep files in the database.
  if (bucket.some((name) => env[name]) || env.S3_REGION) {
    for (const name of bucket) if (!env[name]) problems.push(`- ${name}: Required with the other S3_ variables`);
  }
  if (result.success && problems.length === 0) {
    return {
      ...result.data,
      MAIL_TRANSPORT: result.data.MAIL_TRANSPORT ?? (production ? 'resend' : 'local'),
      JOBS_RUNNER: result.data.JOBS_RUNNER ?? (env.NODE_ENV === 'test' ? 'off' : 'on'),
      PUBLIC_APP_URL: new URL(result.data.PUBLIC_APP_URL ?? DEVELOPMENT_APP_URL).origin,
      // Without a trailing slash: paths are appended. Enterprise Server's API has a path of its own (`/api/v3`).
      GITHUB_API_URL: result.data.GITHUB_API_URL.replace(/\/+$/, ''),
      GITHUB_WEB_URL: result.data.GITHUB_WEB_URL.replace(/\/+$/, ''),
    };
  }
  throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
}
