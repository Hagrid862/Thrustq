import { describe, expect, it } from 'vitest';
import { EXAMPLE_SIGN_IN_CODE_SECRET, loadConfig } from './config.js';

describe('loadConfig', () => {
  it('fills in defaults for development', () => {
    expect(loadConfig({})).toEqual({
      NODE_ENV: 'development',
      PORT: 3001,
      LOG_LEVEL: 'info',
      MAIL_TRANSPORT: 'local',
      PUBLIC_APP_URL: 'http://localhost:3000',
      SIGN_IN_ALLOWLIST: [],
      SIGN_IN_EMAIL_LIMIT: 5,
      SIGN_IN_EMAIL_WINDOW_MINUTES: 60,
      SIGN_IN_EMAIL_INTERVAL_SECONDS: 60,
      SIGN_IN_IP_LIMIT: 30,
      SIGN_IN_IP_WINDOW_MINUTES: 60,
      SIGN_IN_CONFIRM_IP_LIMIT: 60,
      PERSON_REQUEST_LIMIT: 600,
      FIRST_SYNC_CONCURRENCY: 2,
      FIRST_SYNC_WAIT_SECONDS: 15,
      TRUSTED_PROXY_HOPS: 0,
      JOBS_RUNNER: 'on',
      JOBS_STOP_TIMEOUT_SECONDS: 25,
      CLEANUP_CRON: '0 * * * *',
      CLEANUP_TIME_ZONE: 'UTC',
      ATTACHMENT_WORKSPACE_LIMIT_MB: 1024,
      GITHUB_APP: 'off',
      GITHUB_API_URL: 'https://api.github.com',
      GITHUB_WEB_URL: 'https://github.com',
    });
  });

  it('turns the GitHub App on only with `on`', () => {
    expect(loadConfig({ GITHUB_APP: '' }).GITHUB_APP).toBe('off');
    expect(loadConfig({ GITHUB_APP: 'on' }).GITHUB_APP).toBe('on');
    expect(() => loadConfig({ GITHUB_APP: 'true' })).toThrow('GITHUB_APP');
  });

  it('treats empty values as not set', () => {
    expect(loadConfig({ DATABASE_URL: '', PORT: '' }).DATABASE_URL).toBeUndefined();
  });

  it('reads the values it is given', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      PORT: '8080',
      DATABASE_URL: 'postgres://user:pass@db:5432/thrustq',
      LOG_LEVEL: 'warn',
      RESEND_API_KEY: 'fake-key',
      EMAIL_FROM: 'Thrustq <no-reply@mail.example.com>',
      PUBLIC_APP_URL: 'https://thrustq.example.com/',
      SIGN_IN_CODE_SECRET: 'fake-sign-in-code-secret-0123456789abcdef',
      SIGN_IN_ALLOWLIST: 'Owner@Example.com',
      SIGN_IN_EMAIL_LIMIT: '3',
      SIGN_IN_EMAIL_WINDOW_MINUTES: '30',
      SIGN_IN_EMAIL_INTERVAL_SECONDS: '0',
      SIGN_IN_IP_LIMIT: '100',
      SIGN_IN_IP_WINDOW_MINUTES: '15',
      SIGN_IN_CONFIRM_IP_LIMIT: '12',
      PERSON_REQUEST_LIMIT: '900',
      FIRST_SYNC_CONCURRENCY: '4',
      FIRST_SYNC_WAIT_SECONDS: '0',
      TRUSTED_PROXY_HOPS: '1',
      JOBS_STOP_TIMEOUT_SECONDS: '50',
      CLEANUP_CRON: ' 30 3 * * * ',
      CLEANUP_TIME_ZONE: 'Europe/Warsaw',
      GITHUB_APP: 'on',
    });
    expect(config).toEqual({
      NODE_ENV: 'production',
      PORT: 8080,
      DATABASE_URL: 'postgres://user:pass@db:5432/thrustq',
      LOG_LEVEL: 'warn',
      MAIL_TRANSPORT: 'resend',
      RESEND_API_KEY: 'fake-key',
      EMAIL_FROM: 'Thrustq <no-reply@mail.example.com>',
      PUBLIC_APP_URL: 'https://thrustq.example.com',
      SIGN_IN_CODE_SECRET: 'fake-sign-in-code-secret-0123456789abcdef',
      SIGN_IN_ALLOWLIST: ['owner@example.com'],
      SIGN_IN_EMAIL_LIMIT: 3,
      SIGN_IN_EMAIL_WINDOW_MINUTES: 30,
      SIGN_IN_EMAIL_INTERVAL_SECONDS: 0,
      SIGN_IN_IP_LIMIT: 100,
      SIGN_IN_IP_WINDOW_MINUTES: 15,
      SIGN_IN_CONFIRM_IP_LIMIT: 12,
      PERSON_REQUEST_LIMIT: 900,
      FIRST_SYNC_CONCURRENCY: 4,
      FIRST_SYNC_WAIT_SECONDS: 0,
      TRUSTED_PROXY_HOPS: 1,
      JOBS_RUNNER: 'on',
      JOBS_STOP_TIMEOUT_SECONDS: 50,
      CLEANUP_CRON: '30 3 * * *',
      CLEANUP_TIME_ZONE: 'Europe/Warsaw',
      ATTACHMENT_WORKSPACE_LIMIT_MB: 1024,
      GITHUB_APP: 'on',
      GITHUB_API_URL: 'https://api.github.com',
      GITHUB_WEB_URL: 'https://github.com',
    });
  });

  it('runs the job runner by default, except under NODE_ENV=test unless asked', () => {
    expect(loadConfig({ NODE_ENV: 'production', ...productionBasics() }).JOBS_RUNNER).toBe('on');
    expect(loadConfig({ NODE_ENV: 'test' }).JOBS_RUNNER).toBe('off');
    expect(loadConfig({ NODE_ENV: 'test', JOBS_RUNNER: 'on' }).JOBS_RUNNER).toBe('on');
    expect(loadConfig({ JOBS_RUNNER: 'off' }).JOBS_RUNNER).toBe('off');
    expect(() => loadConfig({ JOBS_RUNNER: 'yes' })).toThrow('JOBS_RUNNER');
  });

  it('refuses a cleanup schedule that is not five cron fields or names no time zone', () => {
    expect(() => loadConfig({ CLEANUP_CRON: '* * * *' })).toThrow('CLEANUP_CRON');
    expect(() => loadConfig({ CLEANUP_CRON: '0 * * * * *' })).toThrow('CLEANUP_CRON');
    expect(() => loadConfig({ CLEANUP_TIME_ZONE: 'Mars/Olympus' })).toThrow('CLEANUP_TIME_ZONE');
    expect(() => loadConfig({ JOBS_STOP_TIMEOUT_SECONDS: '0' })).toThrow('JOBS_STOP_TIMEOUT_SECONDS');
  });

  it('refuses a cleanup schedule that has five fields but is not a cron expression, with a message that says why', () => {
    for (const cron of [
      '61 * * * *',
      '* 25 * * *',
      '0 0 32 * *',
      '0 0 * 13 *',
      '* * * * 8',
      'every hour please',
      'a b c d e',
    ]) {
      expect(() => loadConfig({ CLEANUP_CRON: cron }), cron).toThrow(/CLEANUP_CRON: Must be a valid cron expression/);
    }
    for (const cron of ['*/15 * * * *', '0 3 * * 1-5', '30 3 1,15 * *', '0 0 * JAN MON', '0 */2 * * *']) {
      expect(loadConfig({ CLEANUP_CRON: cron }).CLEANUP_CRON, cron).toBe(cron);
    }
  });

  it('requires a database in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow('DATABASE_URL: Required in production');
  });

  it('reports a missing production database together with other problems', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', PORT: 'eighty' })).toThrow(/PORT[\s\S]*DATABASE_URL/);
  });

  it('lists every bad variable without echoing secret values', () => {
    const run = () => loadConfig({ PORT: 'eighty', DATABASE_URL: 'mysql://user:secret@db/thrustq' });
    expect(run).toThrow(/PORT/);
    expect(run).toThrow(/DATABASE_URL/);
    expect(run).not.toThrow(/secret/);
  });

  describe('mail', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://user:pass@db:5432/thrustq',
      RESEND_API_KEY: 'fake-key',
      EMAIL_FROM: 'no-reply@mail.example.com',
      PUBLIC_APP_URL: 'https://thrustq.example.com',
      SIGN_IN_CODE_SECRET: 'fake-sign-in-code-secret-0123456789abcdef',
      TRUSTED_PROXY_HOPS: '1',
    };

    it('starts in production with Resend, chosen by default or by name', () => {
      expect(loadConfig(production).MAIL_TRANSPORT).toBe('resend');
      expect(loadConfig({ ...production, MAIL_TRANSPORT: 'resend' }).MAIL_TRANSPORT).toBe('resend');
    });

    it('refuses the local transport in production', () => {
      expect(() => loadConfig({ ...production, MAIL_TRANSPORT: 'local' })).toThrow(
        'MAIL_TRANSPORT: The local transport is not allowed in production',
      );
    });

    it.each(['RESEND_API_KEY', 'EMAIL_FROM'])('refuses to start in production without %s', (name) => {
      for (const value of [undefined, '']) {
        expect(() => loadConfig({ ...production, [name]: value })).toThrow(`${name}: Required in production`);
      }
    });

    it('needs the key and the sender when development asks for Resend', () => {
      expect(() => loadConfig({ MAIL_TRANSPORT: 'resend' })).toThrow(
        /RESEND_API_KEY: Required with the resend transport[\s\S]*EMAIL_FROM: Required with the resend transport/,
      );
    });

    it('keeps the local transport in development even when a key is set', () => {
      expect(loadConfig({ RESEND_API_KEY: 'fake-key' }).MAIL_TRANSPORT).toBe('local');
    });

    it('refuses an unknown transport', () => {
      expect(() => loadConfig({ MAIL_TRANSPORT: 'smtp' })).toThrow(/MAIL_TRANSPORT/);
    });

    it.each(['no-reply@mail.example.com', 'Thrustq <no-reply@mail.example.com>'])('accepts the sender %s', (sender) => {
      expect(loadConfig({ EMAIL_FROM: sender }).EMAIL_FROM).toBe(sender);
    });

    it.each(['Thrustq', 'Thrustq <not-an-address>', '"Thrustq <no-reply@mail.example.com>"', 'a@b.com, c@d.com'])(
      'refuses the sender %s',
      (sender) => {
        expect(() => loadConfig({ EMAIL_FROM: sender })).toThrow(/EMAIL_FROM/);
      },
    );

    it('refuses a key with a line break, without echoing it', () => {
      const run = () => loadConfig({ ...production, RESEND_API_KEY: 'fake-secret\n' });
      expect(run).toThrow(/RESEND_API_KEY/);
      expect(run).not.toThrow(/fake-secret/);
    });
  });

  describe('sign-in', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://user:pass@db:5432/thrustq',
      RESEND_API_KEY: 'fake-key',
      EMAIL_FROM: 'no-reply@mail.example.com',
      PUBLIC_APP_URL: 'https://thrustq.example.com',
      SIGN_IN_CODE_SECRET: 'fake-sign-in-code-secret-0123456789abcdef',
      TRUSTED_PROXY_HOPS: '1',
    };

    it.each(['PUBLIC_APP_URL', 'SIGN_IN_CODE_SECRET'])('refuses to start in production without %s', (name) => {
      for (const value of [undefined, '']) {
        expect(() => loadConfig({ ...production, [name]: value })).toThrow(`${name}: Required in production`);
      }
    });

    it('needs an https app URL in production, and accepts http elsewhere', () => {
      for (const url of ['http://thrustq.example.com', 'HTTP://127.0.0.1:3100']) {
        expect(() => loadConfig({ ...production, PUBLIC_APP_URL: url })).toThrow(
          'PUBLIC_APP_URL: Must use https in production',
        );
        expect(loadConfig({ PUBLIC_APP_URL: url }).PUBLIC_APP_URL).toBe(new URL(url).origin);
      }
    });

    it('refuses the example secret in production, and accepts it in development', () => {
      expect(() => loadConfig({ ...production, SIGN_IN_CODE_SECRET: EXAMPLE_SIGN_IN_CODE_SECRET })).toThrow(
        'SIGN_IN_CODE_SECRET: The example value is not allowed in production',
      );
      expect(loadConfig({ SIGN_IN_CODE_SECRET: EXAMPLE_SIGN_IN_CODE_SECRET }).SIGN_IN_CODE_SECRET).toBe(
        EXAMPLE_SIGN_IN_CODE_SECRET,
      );
    });

    it('refuses a short secret without echoing it', () => {
      const run = () => loadConfig({ SIGN_IN_CODE_SECRET: 'fake-short-secret' });
      expect(run).toThrow(/SIGN_IN_CODE_SECRET/);
      expect(run).not.toThrow(/fake-short-secret/);
    });

    it.each([
      'thrustq.example.com',
      'ftp://thrustq.example.com',
      'https://thrustq.example.com/app',
      'https://a:b@x.test',
    ])('refuses the app URL %s', (url) => {
      expect(() => loadConfig({ PUBLIC_APP_URL: url })).toThrow(/PUBLIC_APP_URL/);
    });

    it('normalises the allowlist and ignores empty entries', () => {
      expect(loadConfig({ SIGN_IN_ALLOWLIST: ' A@Example.com, b@example.com ,,' }).SIGN_IN_ALLOWLIST).toEqual([
        'a@example.com',
        'b@example.com',
      ]);
    });

    it('refuses an allowlist with something that is not an address', () => {
      expect(() => loadConfig({ SIGN_IN_ALLOWLIST: 'a@example.com,nobody' })).toThrow(/SIGN_IN_ALLOWLIST/);
    });
  });

  describe('rate limits', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://user:pass@db:5432/thrustq',
      RESEND_API_KEY: 'fake-key',
      EMAIL_FROM: 'no-reply@mail.example.com',
      PUBLIC_APP_URL: 'https://thrustq.example.com',
      SIGN_IN_CODE_SECRET: 'fake-sign-in-code-secret-0123456789abcdef',
      TRUSTED_PROXY_HOPS: '1',
    };

    it('needs the trusted proxy hops in production, where 0 is a valid answer', () => {
      for (const value of [undefined, '']) {
        expect(() => loadConfig({ ...production, TRUSTED_PROXY_HOPS: value })).toThrow(
          'TRUSTED_PROXY_HOPS: Required in production',
        );
      }
      expect(loadConfig({ ...production, TRUSTED_PROXY_HOPS: '0' }).TRUSTED_PROXY_HOPS).toBe(0);
    });

    it('takes the name of the header the proxy writes instead of the hops', () => {
      const named = { ...production, TRUSTED_PROXY_HOPS: undefined, TRUSTED_CLIENT_IP_HEADER: ' X-Real-IP ' };
      expect(loadConfig(named).TRUSTED_CLIENT_IP_HEADER).toBe('x-real-ip');
    });

    it.each(['X-Forwarded-For', 'x real ip', 'x-real-ip, cf-connecting-ip'])(
      'refuses TRUSTED_CLIENT_IP_HEADER=%s',
      (value) => {
        expect(() => loadConfig({ TRUSTED_CLIENT_IP_HEADER: value })).toThrow(/TRUSTED_CLIENT_IP_HEADER:/);
      },
    );

    it('turns the interval off with 0', () => {
      expect(loadConfig({ SIGN_IN_EMAIL_INTERVAL_SECONDS: '0' }).SIGN_IN_EMAIL_INTERVAL_SECONDS).toBe(0);
    });

    it.each([
      ['SIGN_IN_EMAIL_LIMIT', '0'],
      ['SIGN_IN_EMAIL_LIMIT', 'five'],
      ['SIGN_IN_EMAIL_WINDOW_MINUTES', '0'],
      ['SIGN_IN_EMAIL_WINDOW_MINUTES', '1441'],
      ['SIGN_IN_EMAIL_INTERVAL_SECONDS', '-1'],
      ['SIGN_IN_EMAIL_INTERVAL_SECONDS', '1.5'],
      ['SIGN_IN_IP_LIMIT', '0'],
      ['SIGN_IN_IP_WINDOW_MINUTES', '0'],
      ['SIGN_IN_CONFIRM_IP_LIMIT', '0'],
      ['PERSON_REQUEST_LIMIT', '0'],
      ['FIRST_SYNC_CONCURRENCY', '0'],
      ['FIRST_SYNC_WAIT_SECONDS', '26'],
      ['TRUSTED_PROXY_HOPS', '-1'],
      ['TRUSTED_PROXY_HOPS', '11'],
    ])('refuses %s=%s', (name, value) => {
      expect(() => loadConfig({ [name]: value })).toThrow(new RegExp(`${name}:`));
    });
  });

  it('takes a bucket for files only whole, and names what is missing', () => {
    const bucket = {
      S3_ENDPOINT: 'https://account.r2.example.test',
      S3_BUCKET: 'thrustq-files',
      S3_ACCESS_KEY_ID: 'key',
      S3_SECRET_ACCESS_KEY: 'secret',
    };
    expect(loadConfig(bucket)).toMatchObject(bucket);
    expect(() => loadConfig({ S3_BUCKET: 'thrustq-files' })).toThrow(
      /S3_ENDPOINT: Required.*\n.*S3_ACCESS_KEY_ID: Required.*\n.*S3_SECRET_ACCESS_KEY: Required/,
    );
    expect(() => loadConfig({ S3_REGION: 'auto' })).toThrow(/S3_BUCKET: Required/);
  });
});

function productionBasics() {
  return {
    DATABASE_URL: 'postgres://user:pass@db:5432/thrustq',
    RESEND_API_KEY: 'fake-key',
    EMAIL_FROM: 'no-reply@mail.example.com',
    PUBLIC_APP_URL: 'https://thrustq.example.com',
    SIGN_IN_CODE_SECRET: 'fake-sign-in-code-secret-0123456789abcdef',
    TRUSTED_PROXY_HOPS: '1',
  };
}
