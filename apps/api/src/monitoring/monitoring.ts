// Error tracking of the API (#143, docs/guides/monitoring.md). Without SENTRY_DSN everything here does nothing.
// Only errors are sent: no tracing, no breadcrumbs, no request data. `scrubEvent` cleans every event.
import * as Sentry from '@sentry/node';
import { createEventFilter } from '@thrustq/shared/monitoring';
import { errorForLog, isQueryError } from '../common/error-for-log.js';
import type { Config } from '../config/config.js';

type Tags = Partial<
  Record<'route' | 'method' | 'status' | 'request_id' | 'job' | 'source', string | number | undefined>
>;

/** The free plan's quota is shared by the organization: what one process may send. */
const LIMITS = { hourly: 20, daily: 50 };

/**
 * A failed query's message has its parameters (an address, a hash), so what is sent has the text the log gets
 * instead. `captureError` passes such an error through here; a crash (`uncaughtException`, `unhandledRejection`)
 * reaches the SDK directly, so `beforeSend` does the same.
 */
function cleanQueryError(error: unknown): Error {
  const text = errorForLog(error);
  const clean = new Error(text.split('\n', 1)[0]);
  clean.name = 'DrizzleQueryError';
  clean.stack = `${clean.name}: ${text}`;
  return clean;
}

export function initMonitoring(
  config: Pick<Config, 'SENTRY_DSN' | 'RAILWAY_GIT_COMMIT_SHA' | 'RAILWAY_ENVIRONMENT_NAME' | 'NODE_ENV'>,
  // Tests pass their own.
  transport?: Sentry.NodeOptions['transport'],
): void {
  if (!config.SENTRY_DSN) return;
  const filter = createEventFilter(LIMITS);
  Sentry.initWithoutDefaultIntegrations({
    dsn: config.SENTRY_DSN,
    release: config.RAILWAY_GIT_COMMIT_SHA,
    environment: config.RAILWAY_ENVIRONMENT_NAME ?? config.NODE_ENV,
    // A crash still ends the process, as without the SDK: Railway restarts it.
    integrations: [Sentry.onUncaughtExceptionIntegration(), Sentry.onUnhandledRejectionIntegration({ mode: 'strict' })],
    maxBreadcrumbs: 0,
    sendClientReports: false,
    includeServerName: false,
    beforeSend: (event, hint) => {
      const original = hint.originalException;
      if (isQueryError(original)) {
        const clean = cleanQueryError(original);
        const parse = Sentry.getClient()?.getOptions().stackParser;
        event.exception = {
          values: [
            {
              type: clean.name,
              value: clean.message,
              mechanism: event.exception?.values?.at(-1)?.mechanism,
              stacktrace: { frames: parse?.(clean.stack ?? '', 1) },
            },
          ],
        };
      }
      return filter(event);
    },
    ...(transport ? { transport } : {}),
  });
}

/**
 * What is sent in place of an error. pg-boss emits plain objects with a message and a stack; anything else that is not
 * an `Error` is only named by its type.
 */
function reportable(error: unknown): Error {
  if (isQueryError(error)) return cleanQueryError(error);
  if (error instanceof Error) return error;
  const { name, message, stack } = (typeof error === 'object' && error !== null ? error : {}) as Record<
    string,
    unknown
  >;
  if (typeof message !== 'string') return new Error(`A ${typeof error} was thrown`);
  const copy = new Error(message);
  if (typeof name === 'string') copy.name = name;
  copy.stack = typeof stack === 'string' ? stack : `${copy.name}: ${message}`;
  return copy;
}

export function captureError(error: unknown, tags: Tags = {}): void {
  if (Sentry.getClient()) Sentry.captureException(reportable(error), { tags });
}
