import { createPrivateKey, type KeyObject, sign } from 'node:crypto';
import {
  NATIVE_TIME_TO_LIVE_SECONDS,
  NATIVE_TIMEOUT_MS,
  type NativeDevice,
  type NativeMessage,
  type NativeResult,
} from './native-push.js';

// Google's push service (Firebase Cloud Messaging, HTTP v1) with a service account: its key signs for an access
// token, and that sends one message a device.

export interface FcmAccount {
  readonly projectId: string;
  readonly clientEmail: string;
  readonly privateKey: KeyObject;
}

/** The Android notification channel the app makes (`apps/mobile/src/push/register.ts`). */
export const FCM_CHANNEL_ID = 'inbox';

export const FCM_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const ACCESS_SECONDS = 60 * 60;
/** A new access token is asked for this long before the old one ends. */
const ACCESS_MARGIN_SECONDS = 5 * 60;

/** The service account's JSON, as it is or base64 of it. Null when it is neither, or lacks what is needed. */
export function fcmAccount(value: string): FcmAccount | null {
  try {
    const text = value.trim().startsWith('{') ? value : Buffer.from(value, 'base64').toString('utf8');
    const json = JSON.parse(text) as { project_id?: unknown; client_email?: unknown; private_key?: unknown };
    const { project_id: projectId, client_email: clientEmail, private_key: pem } = json;
    if (typeof projectId !== 'string' || !/^[a-z0-9-]+$/.test(projectId)) return null;
    if (typeof clientEmail !== 'string' || !clientEmail || typeof pem !== 'string') return null;
    const privateKey = createPrivateKey(pem);
    return privateKey.asymmetricKeyType === 'rsa' ? { projectId, clientEmail, privateKey } : null;
  } catch {
    return null;
  }
}

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/**
 * The request of a message. `data.body` is what `expo-notifications` hands the app as the notification's data, also
 * after a tap on one the system showed while the app was closed.
 */
export function fcmMessage(token: string, message: NativeMessage) {
  return {
    message: {
      token,
      notification: { title: message.title, body: message.body },
      data: { body: JSON.stringify(message.data), tag: message.tag },
      android: {
        priority: 'high',
        ttl: `${NATIVE_TIME_TO_LIVE_SECONDS}s`,
        notification: { tag: message.tag, channel_id: FCM_CHANNEL_ID },
      },
    },
  };
}

interface FcmError {
  error?: { status?: string; details?: { errorCode?: string }[] };
}

export function createFcmSender(account: FcmAccount, fetcher: typeof fetch = fetch) {
  let access: { token: Promise<string | null>; until: number } | undefined;

  const requestToken = async (now: number): Promise<string | null> => {
    const claims = { iss: account.clientEmail, scope: SCOPE, aud: FCM_TOKEN_URL, iat: now, exp: now + ACCESS_SECONDS };
    const unsigned = `${base64url({ alg: 'RS256', typ: 'JWT' })}.${base64url(claims)}`;
    const signature = sign('sha256', Buffer.from(unsigned), account.privateKey).toString('base64url');
    const response = await fetcher(FCM_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`,
      }).toString(),
      signal: AbortSignal.timeout(NATIVE_TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => ({}))) as { access_token?: unknown };
    return response.ok && typeof body.access_token === 'string' ? body.access_token : null;
  };

  /** One request for every sender that needs it. A refusal is not kept: the next message asks again. */
  const accessToken = (asOf: Date): Promise<string | null> => {
    const now = Math.floor(asOf.getTime() / 1000);
    if (!access || now >= access.until) {
      const next = { token: requestToken(now), until: now + ACCESS_SECONDS - ACCESS_MARGIN_SECONDS };
      access = next;
      const forget = () => {
        if (access === next) access = undefined;
      };
      next.token.then((token) => token ?? forget(), forget);
    }
    return access.token;
  };

  return {
    async send(device: NativeDevice, message: NativeMessage, asOf: Date): Promise<NativeResult> {
      try {
        const token = await accessToken(asOf);
        if (!token) return { outcome: 'failed', reason: 'access_token_refused' };
        const response = await fetcher(`https://fcm.googleapis.com/v1/projects/${account.projectId}/messages:send`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(fcmMessage(device.token, message)),
          signal: AbortSignal.timeout(NATIVE_TIMEOUT_MS),
        });
        if (response.ok) return { outcome: 'sent' };
        const { error } = (await response.json().catch(() => ({}))) as FcmError;
        const reason = error?.details?.find((detail) => detail.errorCode)?.errorCode ?? error?.status;
        if (response.status === 401) access = undefined;
        // The app was removed, or its token was made for another Firebase project.
        const gone = response.status === 404 || reason === 'UNREGISTERED' || reason === 'SENDER_ID_MISMATCH';
        return { outcome: gone ? 'gone' : 'failed', reason: reason ?? String(response.status) };
      } catch {
        return { outcome: 'unreachable' };
      }
    },
  };
}
