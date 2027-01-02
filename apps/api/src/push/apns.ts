import { createPrivateKey, type KeyObject, sign } from 'node:crypto';
import { type ClientHttp2Session, connect, constants } from 'node:http2';
import type { ApnsEnvironment } from '@thrustq/shared';
import {
  NATIVE_TIME_TO_LIVE_SECONDS,
  NATIVE_TIMEOUT_MS,
  type NativeDevice,
  type NativeMessage,
  type NativeResult,
  type NativeSender,
} from './native-push.js';

// Apple's push service with a token signing key (a `.p8` file): one HTTP/2 POST a device.

export interface ApnsKey {
  readonly key: KeyObject;
  readonly keyId: string;
  readonly teamId: string;
  /** The app's bundle identifier: the topic Apple delivers to. */
  readonly bundleId: string;
}

export const APNS_ORIGINS: Record<ApnsEnvironment, string> = {
  development: 'https://api.sandbox.push.apple.com',
  production: 'https://api.push.apple.com',
};

/** Apple refuses a provider token older than an hour, and one made anew more often than every 20 minutes. */
const PROVIDER_TOKEN_SECONDS = 40 * 60;
/** Reasons that say the token will never work again. */
const GONE_REASONS = new Set(['BadDeviceToken', 'DeviceTokenNotForTopic', 'Unregistered']);

/** The key of a `.p8` file, or null when the text is not one. Line breaks may be written as `\n`. */
export function apnsKey(pem: string, keyId: string, teamId: string, bundleId: string): ApnsKey | null {
  try {
    const key = createPrivateKey(pem.replaceAll('\\n', '\n'));
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return null;
    return { key, keyId, teamId, bundleId };
  } catch {
    return null;
  }
}

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** The payload of a message: `body` is what `expo-notifications` hands the app as the notification's data. */
export function apnsPayload(message: NativeMessage) {
  return {
    aps: {
      alert: { title: message.title, body: message.body },
      sound: 'default',
      'thread-id': message.data.workspace_id,
    },
    body: message.data,
  };
}

export function createApnsSender(
  apns: ApnsKey,
  origins: Record<ApnsEnvironment, string> = APNS_ORIGINS,
  timeoutMs = NATIVE_TIMEOUT_MS,
) {
  let provider: { token: string; issuedAt: number } | undefined;

  const providerToken = (asOf: Date): string => {
    const now = Math.floor(asOf.getTime() / 1000);
    if (!provider || now - provider.issuedAt >= PROVIDER_TOKEN_SECONDS || now < provider.issuedAt) {
      const unsigned = `${base64url({ alg: 'ES256', kid: apns.keyId })}.${base64url({ iss: apns.teamId, iat: now })}`;
      const signature = sign('sha256', Buffer.from(unsigned), { key: apns.key, dsaEncoding: 'ieee-p1363' });
      provider = { token: `${unsigned}.${signature.toString('base64url')}`, issuedAt: now };
    }
    return provider.token;
  };

  return {
    /** One connection to each gateway, made when first needed and kept until `close`. */
    open(): NativeSender {
      const sessions = new Map<string, ClientHttp2Session>();
      const sessionTo = (origin: string) => {
        let session = sessions.get(origin);
        if (!session || session.closed || session.destroyed) {
          session = connect(origin);
          // A failure is reported by the request that met it.
          session.on('error', () => undefined);
          sessions.set(origin, session);
        }
        return session;
      };

      const post = (device: NativeDevice, message: NativeMessage, asOf: Date) =>
        new Promise<NativeResult>((resolve) => {
          const session = sessionTo(origins[device.apnsEnvironment ?? 'production']);
          const request = session.request({
            [constants.HTTP2_HEADER_METHOD]: 'POST',
            [constants.HTTP2_HEADER_PATH]: `/3/device/${device.token}`,
            authorization: `bearer ${providerToken(asOf)}`,
            'apns-topic': apns.bundleId,
            'apns-push-type': 'alert',
            'apns-priority': '10',
            'apns-expiration': String(Math.floor(asOf.getTime() / 1000) + NATIVE_TIME_TO_LIVE_SECONDS),
            'apns-collapse-id': message.tag.slice(0, 64),
            'content-type': 'application/json',
          });
          let status = 0;
          let body = '';
          request.setEncoding('utf8');
          request.on('response', (headers) => {
            status = Number(headers[constants.HTTP2_HEADER_STATUS]);
          });
          request.on('data', (chunk: string) => {
            body += chunk;
          });
          request.setTimeout(timeoutMs, () => {
            // A stream of a connection that is not up yet only closes with it: cancelled alone, it waits for TCP.
            if (session.connecting) session.destroy();
            else request.close(constants.NGHTTP2_CANCEL);
          });
          // `close` follows every end of the stream, an error among them.
          request.on('error', () => undefined);
          request.on('close', () => {
            if (status === 200) return resolve({ outcome: 'sent' });
            if (status === 0) return resolve({ outcome: 'unreachable' });
            let reason = String(status);
            try {
              reason = String((JSON.parse(body) as { reason?: unknown }).reason ?? status);
            } catch {
              // A refusal without a JSON body keeps its status.
            }
            resolve({ outcome: status === 410 || GONE_REASONS.has(reason) ? 'gone' : 'failed', reason });
          });
          request.end(JSON.stringify(apnsPayload(message)));
        });

      return {
        async send(device, message, asOf) {
          try {
            return await post(device, message, asOf);
          } catch {
            return { outcome: 'unreachable' };
          }
        },
        close() {
          for (const session of sessions.values()) session.close();
          sessions.clear();
        },
      };
    },
  };
}
