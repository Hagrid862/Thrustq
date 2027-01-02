import { createTunnel } from '../../lib/monitoring/tunnel';

export const POST = createTunnel({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // Read when the server runs, not at build time: the same variable as the API's.
  clientIpHeader: process.env.TRUSTED_CLIENT_IP_HEADER?.trim() || undefined,
});
