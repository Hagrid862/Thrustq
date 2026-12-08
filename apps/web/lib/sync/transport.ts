import { api } from '../api/client';
import type { PushSender } from './engine';

/** `POST /api/sync/push` through the typed client: the session cookie, `ApiRequestError` on failure. */
export const sendPush: PushSender = (request, signal) => api('post', '/api/sync/push', { body: request, signal });
