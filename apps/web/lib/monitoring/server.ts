// Errors of the web server itself (rendering a page, a route handler). Same rules as the API's monitoring.
import * as Sentry from '@sentry/node';
import { createEventFilter } from '@thrustq/shared/monitoring';

const filter = createEventFilter({ hourly: 10, daily: 20 });

export function captureServerError(
  dsn: string,
  error: unknown,
  route: string,
  // Tests pass their own.
  transport?: Sentry.NodeOptions['transport'],
): void {
  if (!(error instanceof Error)) return;
  if (!Sentry.getClient()) {
    Sentry.initWithoutDefaultIntegrations({
      dsn,
      release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
      environment: process.env.RAILWAY_ENVIRONMENT_NAME ?? 'production',
      integrations: [],
      maxBreadcrumbs: 0,
      sendClientReports: false,
      includeServerName: false,
      beforeSend: (event) => filter(event),
      ...(transport ? { transport } : {}),
    });
  }
  Sentry.captureException(error, { tags: { source: 'web', route } });
}
