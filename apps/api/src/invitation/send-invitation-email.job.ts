import { z } from 'zod';
import { defineJob } from '../jobs/job.js';

/**
 * Makes the token of an email invitation, stores its hash and sends the email (ADR 0003). Queued in the transaction
 * that creates or resends the invitation. The payload is the invitation's id only: the token never touches the queue.
 */
export const sendInvitationEmailJob = defineJob({
  name: 'invitation.send-email',
  payload: z.strictObject({ invitationId: z.uuid() }),
  // The mail provider may be down for a while: about 15 minutes of retries (30 s, 1 min, 2 min, 4 min, 8 min).
  retry: { limit: 5, delaySeconds: 30, backoff: true },
  timeoutSeconds: 60,
  concurrency: 'standard',
});
