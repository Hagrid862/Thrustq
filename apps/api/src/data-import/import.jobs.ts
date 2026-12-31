import { z } from 'zod';
import { defineJob, type JobDefinition } from '../jobs/job.js';

// The background jobs of an import. A payload carries the import's id alone: never a token.

const payload = z.strictObject({ importId: z.uuid() });

/** Reads the source for the preview. */
export const scanImportJob = defineJob({
  name: 'import.scan',
  payload,
  retry: { limit: 1, delaySeconds: 30, backoff: false },
  timeoutSeconds: 30 * 60,
  concurrency: 'standard',
}) satisfies JobDefinition;

/** Reads the source again and makes the issues. A retry goes on where the last attempt stopped. */
export const runImportJob = defineJob({
  name: 'import.run',
  payload,
  retry: { limit: 3, delaySeconds: 60, backoff: true },
  timeoutSeconds: 2 * 60 * 60,
  concurrency: 'standard',
}) satisfies JobDefinition;
