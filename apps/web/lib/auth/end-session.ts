import { api } from '../api/client';

/**
 * `POST /api/auth/sign-out`, for someone who is not in a workspace and wants another address: they have no local copy
 * and no queued changes. Signing out of a workspace (F21) has to send the queue and delete the local copy first, so it
 * must not use this alone. Resolves `false` when the session may still be open. Never throws.
 */
export async function endSession(send: typeof api = api): Promise<boolean> {
  try {
    await send('post', '/api/auth/sign-out');
    return true;
  } catch {
    return false;
  }
}
