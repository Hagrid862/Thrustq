// Error tracking of the API (#143, docs/guides/monitoring.md). Without SENTRY_DSN everything here does nothing.
// Only errors are sent: no tracing, no breadcrumbs, no request data. `scrubEvent` cleans every event.
import * as Sentry from '@sentry/node';
import { createThrottle, scrubEvent } from '@thrustq/shared/monitoring';
import { DrizzleQueryError } from 'drizzle-orm';
import { errorForLog } from '../common/error-for-log.js';
import type { Config } from '../config/config.js';

type Tags = Partial<
  Record<'route' | 'method' | 'status' | 'request_id' | 'job' | 'source', string | number | undefined>
>;

/** The free plan's quota is shared by the organization: one kind of error once an hour, 20 kinds an hour. */
const throttleOptions = { limit: 20, windowMs: 60 * 60 * 1000 };
let allow = createThrottle(throttleOptions);

export function initMonitoring(
  config: Pick<Config, 'SENTRY_DSN' | 'RAILWAY_GIT_COMMIT_SHA' | 'RAILWAY_ENVIRONMENT_NAME' | 'NODE_ENV'>,
  // Tests pass their own.
  transport?: Sentry.NodeOptions['transport'],
): void {
  if (!config.SENTRY_DSN) return;
  allow = createThrottle(throttleOptions);
  Sentry.initWithoutDefaultIntegrations({
    dsn: config.SENTRY_DSN,
    release: config.RAILWAY_GIT_COMMIT_SHA,
    environment: config.RAILWAY_ENVIRONMENT_NAME ?? config.NODE_ENV,
    // A crash still ends the process, as without the SDK: Railway restarts it.
    integrations: [Sentry.onUncaughtExceptionIntegration(), Sentry.onUnhandledRejectionIntegration({ mode: 'strict' })],
    maxBreadcrumbs: 0,
    sendClientReports: false,
    includeServerName: false,
    beforeSend: (event) => scrubEvent(event),
    ...(transport ? { transport } : {}),
  });
}

/**
 * What is sent in place of an error. A failed query's message has its parameters (an address, a hash), so it gets the
 * text the log gets. Something thrown that is not an `Error` is only named by its type.
 */
function reportable(error: unknown): Error {
  if (error instanceof DrizzleQueryError) {
    const text = errorForLog(error);
    const clean = new Error(text.split('\n', 1)[0]);
    clean.name = 'DrizzleQueryError';
    clean.stack = `${clean.name}: ${text}`;
    return clean;
  }
  return error instanceof Error ? error : new Error(`A ${typeof error} was thrown`);
}

export function captureError(error: unknown, tags: Tags = {}): void {
  if (!Sentry.getClient()) return;
  const clean = reportable(error);
  if (!allow(`${clean.name}:${clean.message}:${clean.stack?.split('\n')[1] ?? ''}`)) return;
  Sentry.captureException(clean, { tags });
}
