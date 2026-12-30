import {
  currentUserSchema,
  type Health,
  healthSchema,
  parsePullResponse,
  SYNC_PROTOCOL_VERSION,
  SYNC_USER_HEADER,
  signInRequestResultSchema,
} from '@thrustq/shared';
import type { z } from 'zod';

// The post-deploy smoke test (#142): a few requests that show a deploy is serving. Every check says `ok`, `fail` or
// `skip` in one line. A line holds a status, a check name and a short reason, never a response body, a cookie or the
// address of a person: what a check reads from the server is validated, then summarised.

export interface Settings {
  /** Where the API answers: the web origin in production (the API has no public domain), or the API itself. */
  readonly baseUrl: URL;
  /** The web app, when it is a different origin from `baseUrl`, or `baseUrl` itself when SMOKE_WEB_URL is that. */
  readonly webUrl: URL | null;
  /** Opt-in: the address a real sign-in email is requested for. */
  readonly email: string | null;
  /** Opt-in: the `Cookie` header value of a signed-in session. */
  readonly cookie: string | null;
}

export type Status = 'ok' | 'fail' | 'skip';

export interface CheckResult {
  readonly name: string;
  readonly status: Status;
  readonly detail: string;
  readonly ms: number;
}

const TIMEOUT_MS = 15_000;
const SESSION_COOKIE_NAMES = ['__Host-thrustq_session', 'thrustq_session'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A check that did not pass, with a reason that is safe to print. */
class CheckFailure extends Error {}
/** A check that was not run, with why. */
class Skipped extends Error {}

/**
 * Reads the settings from the environment. Returns the problems (one line each, never a value) when it can't: the
 * command then exits with 2 before it sends anything.
 */
export function readSettings(env: Record<string, string | undefined>): Settings | { readonly problems: string[] } {
  const problems: string[] = [];
  const origin = (name: string, required: boolean): URL | null => {
    const value = env[name]?.trim();
    if (!value) {
      if (required) problems.push(`${name} is required: the origin of the API, e.g. https://thrustq.example.com`);
      return null;
    }
    const url = URL.parse(value);
    if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
      problems.push(`${name} must be an http or https URL`);
      return null;
    }
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      problems.push(`${name} must be an origin only: no path, query, fragment or credentials`);
      return null;
    }
    return url;
  };
  const baseUrl = origin('SMOKE_BASE_URL', true);
  const webUrl = origin('SMOKE_WEB_URL', false);
  const email = env.SMOKE_EMAIL?.trim() || null;
  const cookie = env.SMOKE_SESSION_COOKIE?.trim() || null;
  if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) problems.push('SMOKE_EMAIL must be an email address');
  if (cookie && !/^[!-~]+$/.test(cookie)) {
    problems.push('SMOKE_SESSION_COOKIE must be the session token, or name=token, without spaces or line breaks');
  }
  // A cookie or an address must not cross the network in the clear.
  if (baseUrl?.protocol === 'http:' && !LOCAL_HOSTS.has(baseUrl.hostname) && (email || cookie)) {
    problems.push('SMOKE_BASE_URL must be https when SMOKE_EMAIL or SMOKE_SESSION_COOKIE is set');
  }
  if (problems.length > 0 || !baseUrl) return { problems };
  return { baseUrl, webUrl, email, cookie };
}

/** The `Cookie` header for a bare token (the cookie's name follows the scheme, as the API's does) or `name=token`. */
export function cookieHeader(value: string, baseUrl: URL): string {
  if (SESSION_COOKIE_NAMES.some((name) => value.startsWith(`${name}=`))) return value;
  const name = baseUrl.protocol === 'https:' ? SESSION_COOKIE_NAMES[0] : SESSION_COOKIE_NAMES[1];
  return `${name}=${value}`;
}

export interface Dependencies {
  readonly fetch: typeof fetch;
  /** Runs once after each check, e.g. to print its line. */
  readonly report?: (result: CheckResult) => void;
}

/** Strings that must never reach the output: the cookie, its value and the address. */
function scrubber(settings: Settings): (text: string) => string {
  const secrets = new Set<string>();
  for (const secret of [settings.cookie, settings.email]) {
    if (!secret) continue;
    secrets.add(secret);
    secrets.add(secret.slice(secret.indexOf('=') + 1));
  }
  return (text) => [...secrets].filter(Boolean).reduce((out, secret) => out.split(secret).join('[redacted]'), text);
}

function problemsOf(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join('.') || '(body)'}: ${issue.code}`)
    .join('; ');
}

/** Runs every check once, in order, and returns their results. A failed check does not stop the others. */
export async function runSmoke(settings: Settings, deps: Dependencies): Promise<CheckResult[]> {
  const { baseUrl, webUrl, email, cookie } = settings;
  const scrub = scrubber(settings);
  const results: CheckResult[] = [];

  const call = async (
    url: URL,
    init: { method?: string; headers?: Record<string, string>; body?: unknown; follow?: boolean } = {},
  ) => {
    let response: Response;
    try {
      response = await deps.fetch(url, {
        method: init.method ?? 'GET',
        headers: { ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...init.headers },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        // The cookie and the address only go where they were sent: an API answer that redirects is a failure.
        redirect: init.follow ? 'follow' : 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : '';
      const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : `no answer${cause}`;
      throw new CheckFailure(`${init.method ?? 'GET'} ${url.pathname}: ${reason}`);
    }
    return response;
  };

  /** The body as JSON, read once; anything else is a failure that does not quote it. */
  const json = async (response: Response, what: string): Promise<unknown> => {
    try {
      return await response.json();
    } catch {
      throw new CheckFailure(`${what}: HTTP ${response.status} with a body that is not JSON`);
    }
  };

  const parse = <T extends z.ZodType>(schema: T, body: unknown, what: string): z.infer<T> => {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new CheckFailure(`${what}: unexpected answer (${problemsOf(parsed.error)})`);
    return parsed.data;
  };

  const run = async (name: string, check: () => Promise<string>) => {
    const started = performance.now();
    let status: Status = 'ok';
    let detail: string;
    try {
      detail = await check();
    } catch (error) {
      if (error instanceof Skipped) {
        status = 'skip';
        detail = error.message;
      } else {
        status = 'fail';
        detail = error instanceof CheckFailure ? error.message : `unexpected error: ${(error as Error).name}`;
      }
    }
    const result = { name, status, detail: scrub(detail), ms: Math.round(performance.now() - started) };
    results.push(result);
    deps.report?.(result);
  };

  // Read by `health`, judged by `migrations`: one request answers both.
  let migrations: Health['migrations'] | null = null;

  await run('health', async () => {
    const response = await call(new URL('/api/health', baseUrl));
    if (response.status !== 200) throw new CheckFailure(`GET /api/health: HTTP ${response.status}, expected 200`);
    const health = parse(healthSchema, await json(response, 'GET /api/health'), 'GET /api/health');
    migrations = health.migrations;
    if (health.database !== 'ok') throw new CheckFailure(`database is ${health.database}, expected ok`);
    return 'HTTP 200, database ok';
  });

  await run('migrations', async () => {
    if (migrations === null) throw new Skipped('there is no health answer to read it from');
    if (migrations !== 'current') throw new CheckFailure(`migrations are ${migrations}, expected current`);
    return 'every migration of the running API is applied';
  });

  await run('web', async () => {
    if (!webUrl) throw new Skipped('SMOKE_WEB_URL is not set');
    const response = await call(new URL('/', webUrl), { follow: true });
    if (!response.ok) throw new CheckFailure(`GET /: HTTP ${response.status}, expected 2xx`);
    await response.body?.cancel();
    return `GET / answers HTTP ${response.status}`;
  });

  await run('web-proxy', async () => {
    if (!webUrl) throw new Skipped('SMOKE_WEB_URL is not set');
    if (webUrl.origin === baseUrl.origin) throw new Skipped('SMOKE_BASE_URL is already the web origin');
    const url = new URL('/api/health', webUrl);
    const response = await call(url);
    if (response.status !== 200) throw new CheckFailure(`GET ${url.pathname}: HTTP ${response.status}, expected 200`);
    const health = parse(healthSchema, await json(response, `GET ${url.pathname}`), `GET ${url.pathname}`);
    if (health.database !== 'ok') throw new CheckFailure(`database is ${health.database}, expected ok`);
    return 'web forwards /api/health to the API, database ok';
  });

  await run('sign-in', async () => {
    if (!email) throw new Skipped('SMOKE_EMAIL is not set; set it to send a real sign-in email to that address');
    const response = await call(new URL('/api/auth/sign-in', baseUrl), { method: 'POST', body: { email } });
    if (response.status === 429) {
      const wait = response.headers.get('retry-after');
      throw new CheckFailure(`rate limited (HTTP 429${wait ? `, retry after ${wait} s` : ''}); wait and run again`);
    }
    if (response.status === 503) throw new CheckFailure('HTTP 503: the mail provider did not accept the email');
    if (response.status !== 200)
      throw new CheckFailure(`POST /api/auth/sign-in: HTTP ${response.status}, expected 200`);
    const result = parse(
      signInRequestResultSchema,
      await json(response, 'POST /api/auth/sign-in'),
      'POST /api/auth/sign-in',
    );
    if (result.status !== 'email_sent') {
      throw new CheckFailure(
        'invite_only: the address may not sign in, so no email was sent; add it to SIGN_IN_ALLOWLIST',
      );
    }
    return 'HTTP 200, email_sent (check the inbox of SMOKE_EMAIL)';
  });

  await run('pull', async () => {
    if (!cookie) throw new Skipped('SMOKE_SESSION_COOKIE is not set; set it to run one sync pull');
    const headers = { Cookie: cookieHeader(cookie, baseUrl) };
    const meResponse = await call(new URL('/api/auth/me', baseUrl), { headers });
    if (meResponse.status === 401) throw new CheckFailure('GET /api/auth/me: HTTP 401, the session cookie was refused');
    if (meResponse.status !== 200) throw new CheckFailure(`GET /api/auth/me: HTTP ${meResponse.status}, expected 200`);
    const me = parse(currentUserSchema, await json(meResponse, 'GET /api/auth/me'), 'GET /api/auth/me');
    if (!me.workspace) throw new CheckFailure('the signed-in person has no workspace to pull');
    const response = await call(new URL('/api/sync/pull', baseUrl), {
      method: 'POST',
      // The person, as every build names them: the web app answers a sync request without it `upgrade_required`.
      headers: { ...headers, [SYNC_USER_HEADER]: me.user.id },
      body: {
        protocol_version: SYNC_PROTOCOL_VERSION,
        workspace_id: me.workspace.id,
        cursor: null,
        held: { teams: [], projects: [] },
      },
    });
    if (response.status !== 200) throw new CheckFailure(`POST /api/sync/pull: HTTP ${response.status}, expected 200`);
    let pulled: ReturnType<typeof parsePullResponse>;
    try {
      pulled = parsePullResponse(await json(response, 'POST /api/sync/pull'));
    } catch (error) {
      if (error instanceof CheckFailure) throw error;
      const issues = (error as z.ZodError).issues;
      throw new CheckFailure(
        `POST /api/sync/pull: unexpected answer (${issues ? problemsOf(error as z.ZodError) : 'invalid'})`,
      );
    }
    if (pulled.type !== 'changes')
      throw new CheckFailure(`POST /api/sync/pull: answered ${pulled.type}, expected changes`);
    return `HTTP 200, changes (${pulled.changes.length} rows, cursor present)`;
  });

  return results;
}

/** One printed line: `ok    health      HTTP 200, database ok (38 ms)`. */
export function formatResult(result: CheckResult): string {
  const label = result.status === 'ok' ? 'ok  ' : result.status === 'fail' ? 'FAIL' : 'skip';
  const time = result.status === 'skip' ? '' : ` (${result.ms} ms)`;
  return `${label}  ${result.name.padEnd(10)}  ${result.detail}${time}`;
}

export function summarise(results: readonly CheckResult[]): string {
  const count = (status: Status) => results.filter((result) => result.status === status).length;
  return `smoke: ${count('ok')} passed, ${count('fail')} failed, ${count('skip')} skipped`;
}
