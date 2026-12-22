// Runs in the browser before the app. It only listens: the error tracker's code is loaded when there is an error to
// send (#143, docs/guides/monitoring.md), so a page without errors pays nothing for it.
import { shouldReport } from './lib/monitoring/should-report';

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  const report = (error: unknown) => {
    if (!shouldReport(error)) return;
    // Offline or a new deploy can make the chunk fail to load; reporting must not raise errors of its own.
    import('./lib/monitoring/browser').then(({ sendError }) => sendError(dsn, error)).catch(() => {});
  };
  window.addEventListener('error', (event) => report(event.error));
  window.addEventListener('unhandledrejection', (event) => report(event.reason));
}
