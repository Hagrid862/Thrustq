// Sends one test error, to check the tracker after a deploy (docs/guides/monitoring.md, "Test error"):
// `node dist/monitoring/test-error.js` inside the API's container. The address in it must arrive as `[email]`.
import { flush } from '@sentry/node';
import { loadConfig } from '../config/config.js';
import { captureError, initMonitoring } from './monitoring.js';

const config = loadConfig(process.env);
if (!config.SENTRY_DSN) {
  console.error('test-error: SENTRY_DSN is not set');
  process.exit(1);
}
initMonitoring(config);
captureError(new Error('Test error from the API for someone@example.com'), { source: 'test' });
const sent = await flush(5000);
console.log(sent ? 'test-error: sent' : 'test-error: not sent in 5 s');
process.exit(sent ? 0 : 1);
