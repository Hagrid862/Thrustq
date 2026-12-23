import type { Instrumentation } from 'next';

export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn || process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { captureServerError } = await import('./lib/monitoring/server');
  // The route's pattern (`/[workspace]/inbox`), not the path someone opened.
  captureServerError(dsn, error, context.routePath);
};
