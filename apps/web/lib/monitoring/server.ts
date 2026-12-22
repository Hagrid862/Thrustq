// Errors of the web server itself (rendering a page, a route handler). Same rules as the API's monitoring.
import * as Sentry from '@sentry/node';
import { createThrottle, scrubEvent } from '@thrustq/shared/monitoring';

const allow = createThrottle({ limit: 20, windowMs: 60 * 60 * 1000 });

export function captureServerError(dsn: string, error: unknown, route: string): void {
  if (!(error instanceof Error) || !allow(`${error.name}:${error.message}:${route}`)) return;
  if (!Sentry.getClient()) {
    Sentry.initWithoutDefaultIntegrations({
      dsn,
      release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
      environment: process.env.RAILWAY_ENVIRONMENT_NAME ?? 'production',
      integrations: [],
      maxBreadcrumbs: 0,
      sendClientReports: false,
      includeServerName: false,
      beforeSend: (event) => scrubEvent(event),
    });
  }
  Sentry.captureException(error, { tags: { source: 'web', route } });
}
