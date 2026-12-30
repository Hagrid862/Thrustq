import type { Config } from '../config/config.js';
import { type VapidKeys, vapidKeys } from './web-push.js';

/** The injection token of the server's `VapidKeys`, or null when web push is not set up. */
export const VAPID_KEYS = Symbol('VapidKeys');

/** `loadConfig` has already refused half a pair and keys that don't belong together. */
export function configuredVapidKeys(config: Config): VapidKeys | null {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = config;
  if (!publicKey || !privateKey) return null;
  return vapidKeys(publicKey, privateKey, config.VAPID_SUBJECT ?? config.PUBLIC_APP_URL);
}
