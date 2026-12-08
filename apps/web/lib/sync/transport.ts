import { api } from '../api/client';
import type { PullSender, PushSender } from './engine';

/** `POST /api/sync/push` through the typed client: the session cookie, `ApiRequestError` on failure. */
export const sendPush: PushSender = (request, signal) => api('post', '/api/sync/push', { body: request, signal });

/** `POST /api/sync/pull` through the typed client. The engine parses the answer with the shared schema. */
export const sendPull: PullSender = (request, signal) => api('post', '/api/sync/pull', { body: request, signal });
