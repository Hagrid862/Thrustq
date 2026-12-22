import { PULL_LINES_TYPE } from '@thrustq/shared';
import { api } from '../api/client';
import type { PullSender, PushSender } from './engine';
import { readPullLines } from './pull-lines';

/** `POST /api/sync/push` through the typed client: the session cookie, `ApiRequestError` on failure. */
export const sendPush: PushSender = (request, signal) => api('post', '/api/sync/push', { body: request, signal });

/** A first sync is asked for a change a line; a server that only knows JSON ignores that and answers JSON (#617). */
const asLines = { headers: { accept: `${PULL_LINES_TYPE}, application/json` }, readBody: readPullLines };

/** `POST /api/sync/pull` through the typed client. The engine parses the answer with the shared schema. */
export const sendPull: PullSender = (request, signal) =>
  api('post', '/api/sync/pull', { body: request, signal, ...(request.cursor === null ? asLines : {}) });
