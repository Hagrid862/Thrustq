import { createTunnel } from '../../lib/monitoring/tunnel';

export const POST = createTunnel({ dsn: process.env.NEXT_PUBLIC_SENTRY_DSN });
