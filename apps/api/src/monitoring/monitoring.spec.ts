import { type ArgumentsHost, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { captureException, close, flush } from '@sentry/node';
import { DrizzleQueryError } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiExceptionFilter } from '../common/errors.js';
import { defineJob } from '../jobs/job.js';
import { JobRunner } from '../jobs/job-runner.js';
import { captureError, initMonitoring } from './monitoring.js';

const sent: string[] = [];

beforeEach(() => {
  sent.length = 0;
  initMonitoring(
    {
      SENTRY_DSN: 'https://public@o1.ingest.de.sentry.io/2',
      RAILWAY_GIT_COMMIT_SHA: 'abc123',
      RAILWAY_ENVIRONMENT_NAME: 'production',
      NODE_ENV: 'production',
    },
    () => ({
      send: async (envelope) => {
        sent.push(JSON.stringify(envelope));
        return {};
      },
      flush: async () => true,
    }),
  );
});

afterEach(async () => {
  await close();
  vi.restoreAllMocks();
});

/** What the filter gets for a request that carries everything that must not leave. */
function host(): ArgumentsHost {
  const request = {
    method: 'POST',
    originalUrl: '/api/workspaces/acme/issues?token=secret-query',
    route: { path: '/api/workspaces/:workspaceId/issues' },
    headers: { cookie: 'session=secret-cookie', authorization: 'Bearer secret-header' },
    body: { email: 'anna@example.com' },
  };
  const response = { locals: { requestId: 'req-1' }, setHeader: () => {}, status: () => ({ json: () => {} }) };
  return { switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }) } as never;
}

const answer = async (error: unknown) => {
  const filter = new ApiExceptionFilter();
  // The log line is not what is tested here.
  vi.spyOn((filter as unknown as { logger: { error: () => void } }).logger, 'error').mockImplementation(() => {});
  filter.catch(error, host());
  await flush(1000);
};

describe('API error reporting', () => {
  it('sends an unexpected error with the release and no personal data', async () => {
    await answer(new Error('No row for anna@example.com'));

    expect(sent).toHaveLength(1);
    const event = sent[0] ?? '';
    expect(event).toContain('"release":"abc123"');
    expect(event).toContain('"environment":"production"');
    expect(event).toContain('No row for [email]');
    expect(event).toContain('/api/workspaces/:workspaceId/issues');
    expect(event).not.toMatch(/anna|acme|secret|cookie|authorization|server_name/);
  });

  it('sends a failed query without its parameters', async () => {
    const cause = Object.assign(new Error('value too long'), { code: '22001' });
    await answer(new DrizzleQueryError('insert into "user" values ($1)', ['anna@example.com'], cause));

    expect(sent[0]).toContain('Query failed (22001): value too long');
    expect(sent[0]).not.toMatch(/anna|insert into/);
  });

  it('sends a 5xx the API chose to answer', async () => {
    await answer(new ServiceUnavailableException('The database does not answer'));
    expect(sent).toHaveLength(1);
  });

  it('sends nothing for an answer below 500', async () => {
    await answer(new NotFoundException());
    expect(sent).toHaveLength(0);
  });

  it('sends the same error once', async () => {
    const error = new Error('again');
    captureError(error);
    captureError(error);
    await flush(1000);
    expect(sent).toHaveLength(1);
  });

  /** A query error whose parameter looks like stack frames, as a value a person typed could. */
  const queryError = () =>
    new DrizzleQueryError(
      'insert into "user" values ($1)',
      ['Anna Nowak\n    at annaNowak (/anna.js:1:1)'],
      Object.assign(new Error('value too long'), { code: '22001' }),
    );

  // How the SDK's `uncaughtException` and `unhandledRejection` handlers report: the error itself, not through
  // `captureError`.
  it('cleans a failed query that crashes the process', async () => {
    captureException(queryError());
    await flush(1000);

    expect(sent[0]).toContain('Query failed (22001): value too long');
    expect(sent[0]).not.toMatch(/anna|insert into/i);
  });

  it('reads the plain objects pg-boss emits, and cleans a query among them', async () => {
    const error = queryError();
    captureError({ message: 'Lock timeout', stack: 'Error: Lock timeout\n    at poll (/app/boss.js:1:1)' });
    captureError({ ...error, message: error.message, stack: error.stack, queue: 'maintenance' });
    await flush(1000);

    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain('Lock timeout');
    expect(sent[0]).toContain('poll');
    expect(sent[1]).toContain('Query failed (22001): value too long');
    expect(sent[1]).not.toMatch(/anna|insert into/i);
  });

  it('counts errors that differ only in what is removed as one', async () => {
    const at = (address: string) =>
      Object.assign(new Error(`No row for ${address}`), { stack: 'Error\n    at x (a:1:1)' });
    captureError(at('anna@example.com'));
    captureError(at('jan@example.com'));
    await flush(1000);
    expect(sent).toHaveLength(1);
  });

  it('reports what the job runner itself raises', async () => {
    const runner = new JobRunner({} as never, {
      logger: { log: () => {}, warn: () => {}, error: () => {} },
      stopTimeoutSeconds: 1,
    });
    runner.register(
      defineJob({
        name: 'test.none',
        payload: z.strictObject({}),
        retry: { limit: 0, delaySeconds: 0, backoff: false },
        timeoutSeconds: 1,
        concurrency: 'standard',
      }),
      async () => {},
    );
    runner.queue.emit('error', { message: 'Polling failed', stack: 'Error: Polling failed' } as never);
    await flush(1000);
    expect(sent[0]).toContain('Polling failed');
    expect(sent[0]).toContain('"source":"job_runner"');
  });
});
