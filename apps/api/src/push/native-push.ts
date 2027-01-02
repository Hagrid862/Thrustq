import type { ApnsEnvironment, PushDevicePlatform } from '@thrustq/shared';
import type { Config } from '../config/config.js';
import { apnsKey, createApnsSender } from './apns.js';
import { createFcmSender, fcmAccount } from './fcm.js';

/** What a device shows, and where a tap on it goes. */
export interface NativeMessage {
  readonly title: string;
  readonly body: string;
  /** A newer message with the same tag replaces the older one. */
  readonly tag: string;
  /** `workspace_id` says whose it is; `path` is a screen of the mobile app, left out when it has none for it. */
  readonly data: { readonly workspace_id: string; readonly path?: string };
}

export interface NativeDevice {
  readonly platform: PushDevicePlatform;
  readonly token: string;
  readonly apnsEnvironment: ApnsEnvironment | null;
}

export interface NativeResult {
  /** `gone`: the token is of no device any more. `unreachable`: no answer came. */
  readonly outcome: 'sent' | 'failed' | 'gone' | 'unreachable';
  /** What the service said about a refusal, for the log. It never holds a token or a key. */
  readonly reason?: string;
}

/** The senders of one run. `close` ends the connections they kept. */
export interface NativeSender {
  send(device: NativeDevice, message: NativeMessage, asOf: Date): Promise<NativeResult>;
  close(): void;
}

export interface NativePush {
  /** The platforms the server has keys for. Empty: nothing is pushed to a device. */
  readonly platforms: readonly PushDevicePlatform[];
  open(): NativeSender;
}

/** The injection token of the server's `NativePush`. Tests replace it with a recorder. */
export const NATIVE_PUSH = Symbol('NativePush');

/** How long a service keeps a message for a device that is off. */
export const NATIVE_TIME_TO_LIVE_SECONDS = 12 * 60 * 60;

/** A service that does not answer holds a sender no longer than this. */
export const NATIVE_TIMEOUT_MS = 5000;

/** The bundle identifier of `apps/mobile`, unless `APNS_BUNDLE_ID` says another. */
const APP_BUNDLE_ID = 'com.hagrid862.thrustq';

/** `loadConfig` has already refused half a set of variables and keys that can't be read. */
export function createNativePush(config: Config): NativePush {
  const apns =
    config.APNS_PRIVATE_KEY && config.APNS_KEY_ID && config.APNS_TEAM_ID
      ? apnsKey(
          config.APNS_PRIVATE_KEY,
          config.APNS_KEY_ID,
          config.APNS_TEAM_ID,
          config.APNS_BUNDLE_ID ?? APP_BUNDLE_ID,
        )
      : null;
  const fcm = config.FCM_SERVICE_ACCOUNT ? fcmAccount(config.FCM_SERVICE_ACCOUNT) : null;
  const apple = apns ? createApnsSender(apns) : null;
  const google = fcm ? createFcmSender(fcm) : null;
  return {
    platforms: [...(apple ? (['ios'] as const) : []), ...(google ? (['android'] as const) : [])],
    open() {
      const connection = apple?.open();
      return {
        async send(device, message, asOf) {
          const sender = device.platform === 'ios' ? connection : google;
          // Registered while the server had that platform's keys.
          if (!sender) return { outcome: 'failed', reason: 'not_configured' };
          return sender.send(device, message, asOf);
        },
        close: () => connection?.close(),
      };
    },
  };
}
