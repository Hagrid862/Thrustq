import { PULL_LINES_TYPE, SYNC_BUILD, SYNC_BUILD_HEADER, SYNC_USER_HEADER } from '@thrustq/shared';
import { api } from '../api/client';
import type { PullSender, PushSender } from './engine';
import { readPullLines } from './pull-lines';

/**
 * `POST /api/sync/push` and `/pull` through the typed client: the session cookie, `ApiRequestError` on failure. Both
 * name the person whose copy this is, so the API refuses them (`401`) once the cookie is someone else's.
 */
export function syncSenders(userId: string): { send: PushSender; sendPull: PullSender } {
  const headers = { [SYNC_USER_HEADER]: userId, [SYNC_BUILD_HEADER]: String(SYNC_BUILD) };
  // A first sync is asked for a change a line; a server that only knows JSON ignores that and answers JSON (#617).
  const asLines = { ...headers, accept: `${PULL_LINES_TYPE}, application/json` };
  return {
    send: (request, signal) => api('post', '/api/sync/push', { body: request, signal, headers }),
    // The engine parses the answer with the shared schema.
    sendPull: (request, signal, answering) => {
      const first = request.cursor === null;
      return api('post', '/api/sync/pull', {
        body: request,
        signal,
        headers: first ? asLines : headers,
        // `undefined` from it has the answer read as JSON.
        readBody: (response) => {
          answering?.();
          return first ? readPullLines(response) : undefined;
        },
      });
    },
  };
}
