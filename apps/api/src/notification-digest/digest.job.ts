import { z } from 'zod';
import { defineJob } from '../jobs/job.js';

/** How often the digest looks for people to email (#445: every 5 minutes). */
export const DIGEST_CRON = '*/5 * * * *';

/**
 * The email digest of unread notifications (P11). No payload: each run reads the database and the clock. The next run is
 * the retry of a failed send, so the job itself is not retried; a run that sent nothing for some person ends as failed,
 * which shows in pg-boss and in the log.
 */
export const notificationDigestJob = defineJob({
  name: 'notification.email-digest',
  payload: z.strictObject({}),
  retry: { limit: 0, delaySeconds: 60, backoff: false },
  // Under the 5 minutes between two runs, so a stuck run is stopped before the next one is due.
  timeoutSeconds: 4 * 60,
  // Two runs at once would only race for the same people (the per-person lock makes that safe anyway).
  concurrency: 'singleton',
});
