import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeServer, pullChanges, WORKSPACE_ID } from './fake-server.ts';
import { main } from './main.ts';
import { cookieHeader, readSettings } from './smoke.ts';

// The whole command against a local fake server: what it sends, what it prints (above all, what it never prints), and
// the exit code.

const TOKEN = 'sEcReT-session-token-0123456789-abcdefghijklmnopqrs';
const EMAIL = 'smoke.person@example.com';
const fake = new FakeServer();
const second = new FakeServer();

beforeAll(async () => {
  await fake.start();
  await second.start();
});
afterAll(async () => {
  await fake.stop();
  await second.stop();
});
beforeEach(() => {
  fake.reset();
  second.reset();
});

async function smoke(env: Record<string, string>, server = fake) {
  const output: string[] = [];
  const code = await main([], { SMOKE_BASE_URL: server.origin, ...env }, (line) => output.push(line));
  return { code, text: output.join('\n'), output };
}

const sent = (path: string, method = 'POST') =>
  fake.requests.filter((request) => request.method === method && request.path === path);

describe('with only SMOKE_BASE_URL', () => {
  it('checks the health, skips the opt-in checks and sends nothing else', async () => {
    const { code, output } = await smoke({});
    expect(code).toBe(0);
    expect(output.find((line) => line.startsWith('ok') && line.includes('health'))).toContain('database ok');
    expect(output.filter((line) => line.startsWith('skip'))).toHaveLength(4);
    expect(output.find((line) => line.includes('migrations'))).toContain('is applied');
    expect(output.at(-1)).toBe('smoke: 2 passed, 0 failed, 4 skipped');
    expect(fake.requests.map((request) => `${request.method} ${request.path}`)).toEqual(['GET /api/health']);
  });

  it('fails when the database is not ok, and says so', async () => {
    fake.routes['GET /api/health'] = () => ({
      body: { status: 'ok', database: 'not-configured', migrations: 'unknown' },
    });
    const { code, text } = await smoke({});
    expect(code).toBe(1);
    expect(text).toContain('FAIL  health');
    expect(text).toContain('database is not-configured');
  });

  it('fails when migrations are pending or unknown, with the health check still ok', async () => {
    for (const migrations of ['pending', 'unknown']) {
      fake.routes['GET /api/health'] = () => ({ body: { status: 'ok', database: 'ok', migrations } });
      const { code, text } = await smoke({});
      expect(code).toBe(1);
      expect(text).toContain('ok    health');
      expect(text).toContain(`migrations are ${migrations}, expected current`);
    }
  });

  it('fails on a 503 and on a body that is not the health answer', async () => {
    fake.routes['GET /api/health'] = () => ({ status: 503, body: { message: 'The database does not answer' } });
    expect((await smoke({})).text).toContain('HTTP 503, expected 200');
    fake.routes['GET /api/health'] = () => ({ raw: '<html>gateway</html>' });
    expect((await smoke({})).text).toContain('not JSON');
    fake.routes['GET /api/health'] = () => ({ body: { status: 'degraded' } });
    expect((await smoke({})).text).toContain('unexpected answer');
  });

  it('fails when nothing answers', async () => {
    const dead = new FakeServer();
    await dead.start();
    const origin = dead.origin;
    await dead.stop();
    const { code, text } = await smoke({ SMOKE_BASE_URL: origin });
    expect(code).toBe(1);
    expect(text).toContain('no answer');
  });

  it('does not follow a redirect of the API', async () => {
    fake.routes['GET /api/health'] = () => ({ status: 307, headers: { location: `${second.origin}/api/health` } });
    const { code, text } = await smoke({});
    expect(code).toBe(1);
    expect(text).toContain('HTTP 307');
    expect(second.requests).toEqual([]);
  });
});

describe('the web origin', () => {
  it('checks that / answers, and that it forwards /api/health to the API', async () => {
    const { code, text } = await smoke({ SMOKE_WEB_URL: second.origin });
    expect(code).toBe(0);
    expect(text).toContain('GET / answers HTTP 200');
    expect(text).toContain('web forwards /api/health to the API, database ok');
    expect(second.requests.map((request) => `${request.method} ${request.path}`)).toEqual(['GET /', 'GET /api/health']);
  });

  it('fails when the page does not answer, or the forward does not reach a healthy API', async () => {
    second.routes['GET /'] = () => ({ status: 502, raw: 'Bad gateway' });
    second.routes['GET /api/health'] = () => ({ status: 502, raw: 'Bad gateway' });
    const { code, text } = await smoke({ SMOKE_WEB_URL: second.origin });
    expect(code).toBe(1);
    expect(text).toContain('FAIL  web         GET /: HTTP 502');
    expect(text).toContain('FAIL  web-proxy   GET /api/health: HTTP 502');
  });

  it('does not repeat the health check when the base is the web origin', async () => {
    const { code, output } = await smoke({ SMOKE_WEB_URL: fake.origin });
    expect(code).toBe(0);
    expect(output.some((line) => line.includes('already the web origin'))).toBe(true);
    expect(sent('/api/health', 'GET')).toHaveLength(1);
  });
});

describe('the sign-in email (SMOKE_EMAIL)', () => {
  it('is not requested unless SMOKE_EMAIL is set', async () => {
    const { text } = await smoke({});
    expect(text).toContain('SMOKE_EMAIL is not set');
    expect(sent('/api/auth/sign-in')).toEqual([]);
  });

  it('asks for the email once, says it is real, and does not print the address', async () => {
    const { code, text } = await smoke({ SMOKE_EMAIL: EMAIL });
    expect(code).toBe(0);
    expect(text).toContain('sends a real sign-in email');
    expect(text).toContain('HTTP 200, email_sent');
    expect(sent('/api/auth/sign-in').map((request) => request.body)).toEqual([{ email: EMAIL }]);
    expect(text).not.toContain(EMAIL);
  });

  it('fails for an invite-only address, a rate limit and a mail provider that refused', async () => {
    fake.routes['POST /api/auth/sign-in'] = () => ({ body: { status: 'invite_only' } });
    expect((await smoke({ SMOKE_EMAIL: EMAIL })).text).toContain('invite_only');
    fake.routes['POST /api/auth/sign-in'] = () => ({ status: 429, headers: { 'retry-after': '60' } });
    expect((await smoke({ SMOKE_EMAIL: EMAIL })).text).toContain('retry after 60 s');
    fake.routes['POST /api/auth/sign-in'] = () => ({ status: 503, body: {} });
    const { code, text } = await smoke({ SMOKE_EMAIL: EMAIL });
    expect(code).toBe(1);
    expect(text).toContain('the mail provider did not accept the email');
  });
});

describe('the sync pull (SMOKE_SESSION_COOKIE)', () => {
  it('is not run unless the cookie is set', async () => {
    const { text } = await smoke({});
    expect(text).toContain('SMOKE_SESSION_COOKIE is not set');
    expect(fake.requests.some((request) => request.cookie !== undefined)).toBe(false);
  });

  it('pulls the session workspace from the start and checks the answer', async () => {
    fake.routes['POST /api/sync/pull'] = () => ({ body: pullChanges([]) });
    const { code, text } = await smoke({ SMOKE_SESSION_COOKIE: TOKEN });
    expect(code).toBe(0);
    expect(text).toContain('HTTP 200, changes (0 rows, cursor present)');
    const [pull] = sent('/api/sync/pull');
    expect(pull?.cookie).toBe(`thrustq_session=${TOKEN}`);
    expect(pull?.syncUser).toBe('0192f0a0-0000-7000-8000-000000000002');
    expect(pull?.body).toEqual({
      protocol_version: 1,
      workspace_id: WORKSPACE_ID,
      cursor: null,
      held: { teams: [], projects: [] },
    });
    expect(sent('/api/sync/pull')).toHaveLength(1);
  });

  it('never prints the cookie, even when the server echoes it', async () => {
    fake.routes['GET /api/auth/me'] = () => ({ status: 500, raw: `boom ${TOKEN}` });
    const failed = await smoke({ SMOKE_SESSION_COOKIE: TOKEN });
    expect(failed.code).toBe(1);
    fake.routes['GET /api/auth/me'] = () => ({ body: { echoed: TOKEN, email: EMAIL } });
    const echoed = await smoke({ SMOKE_SESSION_COOKIE: `thrustq_session=${TOKEN}`, SMOKE_EMAIL: EMAIL });
    expect(echoed.code).toBe(1);
    for (const run of [failed, echoed]) {
      expect(run.text).not.toContain(TOKEN);
      expect(run.text).not.toContain(EMAIL);
    }
  });

  it('fails on a refused session, no workspace, a reset and an answer that is not a pull response', async () => {
    fake.routes['GET /api/auth/me'] = () => ({ status: 401, body: { code: 'unauthorized' } });
    expect((await smoke({ SMOKE_SESSION_COOKIE: TOKEN })).text).toContain('HTTP 401, the session cookie was refused');
    fake.reset();
    const me = fake.routes['GET /api/auth/me'];
    fake.routes['GET /api/auth/me'] = (request) => {
      const reply = me?.(request) ?? {};
      return { body: { ...(reply.body as object), workspace: null } };
    };
    expect((await smoke({ SMOKE_SESSION_COOKIE: TOKEN })).text).toContain('no workspace to pull');
    fake.reset();
    fake.routes['POST /api/sync/pull'] = () => ({ body: { type: 'reset', reason: 'cursor_invalid' } });
    expect((await smoke({ SMOKE_SESSION_COOKIE: TOKEN })).text).toContain('answered reset, expected changes');
    fake.routes['POST /api/sync/pull'] = () => ({ body: { type: 'changes', cursor: 7 } });
    const invalid = await smoke({ SMOKE_SESSION_COOKIE: TOKEN });
    expect(invalid.code).toBe(1);
    expect(invalid.text).toContain('POST /api/sync/pull: unexpected answer');
    fake.routes['POST /api/sync/pull'] = () => ({ status: 429, body: {} });
    expect((await smoke({ SMOKE_SESSION_COOKIE: TOKEN })).text).toContain('HTTP 429, expected 200');
  });

  it('still runs the other checks when one fails', async () => {
    fake.routes['GET /api/health'] = () => ({ status: 503, body: {} });
    const { code, output } = await smoke({ SMOKE_SESSION_COOKIE: TOKEN, SMOKE_EMAIL: EMAIL });
    expect(code).toBe(1);
    expect(output.at(-1)).toBe('smoke: 2 passed, 1 failed, 3 skipped');
  });
});

describe('the settings', () => {
  it('exit with 2 and send nothing when SMOKE_BASE_URL is missing or not an origin', async () => {
    for (const value of [undefined, '', 'thrustq.example.com', 'ftp://x.example.com', 'https://x.example.com/api']) {
      const output: string[] = [];
      const env = value === undefined ? {} : { SMOKE_BASE_URL: value };
      expect(await main([], env, (line) => output.push(line))).toBe(2);
      expect(output.join('\n')).toContain('SMOKE_BASE_URL');
    }
    expect(fake.requests).toEqual([]);
  });

  it('refuse to send an address or a cookie over plain http to a remote host', () => {
    const remote = { SMOKE_BASE_URL: 'http://thrustq.example.com' };
    expect(readSettings({ ...remote, SMOKE_EMAIL: EMAIL })).toHaveProperty('problems');
    expect(readSettings({ ...remote, SMOKE_SESSION_COOKIE: TOKEN })).toHaveProperty('problems');
    expect(readSettings(remote)).not.toHaveProperty('problems');
    expect(readSettings({ SMOKE_BASE_URL: 'http://localhost:3001', SMOKE_EMAIL: EMAIL })).not.toHaveProperty(
      'problems',
    );
  });

  it('refuse a bad address or cookie without quoting it', () => {
    const base = { SMOKE_BASE_URL: 'https://thrustq.example.com' };
    const result = readSettings({ ...base, SMOKE_EMAIL: 'not an address', SMOKE_SESSION_COOKIE: 'a b' });
    expect(result).toHaveProperty('problems');
    const text = JSON.stringify((result as { problems: string[] }).problems);
    expect(text).not.toContain('not an address');
    expect(text).not.toContain('a b');
  });

  it('print the usage for --help', async () => {
    const output: string[] = [];
    expect(await main(['--help'], {}, (line) => output.push(line))).toBe(0);
    expect(output.join('\n')).toContain('SENDS A REAL EMAIL');
  });
});

describe('cookieHeader', () => {
  it('names a bare token by the scheme, as the API names its cookie, and keeps name=token', () => {
    const https = new URL('https://thrustq.example.com');
    const http = new URL('http://localhost:3000');
    expect(cookieHeader('abc', https)).toBe('__Host-thrustq_session=abc');
    expect(cookieHeader('abc', http)).toBe('thrustq_session=abc');
    expect(cookieHeader('__Host-thrustq_session=abc', https)).toBe('__Host-thrustq_session=abc');
    expect(cookieHeader('thrustq_session=abc', http)).toBe('thrustq_session=abc');
  });
});
