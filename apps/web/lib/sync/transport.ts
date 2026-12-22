import { SYNC_USER_HEADER } from '@thrustq/shared';
import { api } from '../api/client';
import type { PullSender, PushSender } from './engine';

/**
 * `POST /api/sync/push` and `/pull` through the typed client: the session cookie, `ApiRequestError` on failure. Both
 * name the person whose copy this is, so the API refuses them (`401`) once the cookie is someone else's.
 */
export function syncSenders(userId: string): { send: PushSender; sendPull: PullSender } {
  const headers = { [SYNC_USER_HEADER]: userId };
  return {
    send: (request, signal) => api('post', '/api/sync/push', { body: request, signal, headers }),
    sendPull: (request, signal) => api('post', '/api/sync/pull', { body: request, signal, headers }),
  };
}
