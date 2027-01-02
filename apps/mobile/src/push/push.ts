import type { PushDeviceConfig, PushDeviceInput } from '@thrustq/shared';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { apiRequest, type RequestOptions } from '../api/client';
import type { Session } from '../auth/session-storage';

// Push notifications. Nothing here runs unless the build was made for it (app.config.js) and the instance says it can
// send to this platform, and only then is the person asked for the permission.

/** The Android channel the instance sends to (`apps/api/src/push/fcm.ts`). */
const CHANNEL_ID = 'inbox';

type Request = <T>(path: string, options?: Omit<RequestOptions, 'token' | 'cookies'>) => Promise<T>;

// Loaded only in a build with push, which is the only one that uses them.
export const notifications = () => require('expo-notifications') as typeof import('expo-notifications');
const application = () => require('expo-application') as typeof import('expo-application');

/** Whether this build was made with push for the platform it runs on. */
export function pushBuilt(): boolean {
  const push = Constants.expoConfig?.extra?.push as Partial<PushDeviceConfig> | undefined;
  return (Platform.OS === 'ios' || Platform.OS === 'android') && push?.[Platform.OS] === true;
}

/** The token this run of the app registered, to take back on sign-out. */
let registered: string | null = null;

/** Tells the instance about this device's token, as Apple or Google gave it. */
export async function sendToken(request: Request, token: string): Promise<void> {
  const body: PushDeviceInput =
    Platform.OS === 'ios'
      ? {
          platform: 'ios',
          token,
          // A development build registers with Apple's sandbox, TestFlight and the store don't.
          environment:
            (await application().getIosPushNotificationServiceEnvironmentAsync()) === 'development'
              ? 'development'
              : 'production',
        }
      : { platform: 'android', token };
  await request('/push/devices', { method: 'PUT', body });
  registered = token;
}

/**
 * Registers this device, when the instance can push to it and the person allows it. Answers false when it does not: an
 * older instance has no such route, and that is not an error either.
 */
export async function registerDevice(request: Request): Promise<boolean> {
  if (!pushBuilt()) return false;
  const config = await request<PushDeviceConfig>('/push/devices/config');
  if (!config[Platform.OS as 'ios' | 'android']) return false;
  const N = notifications();
  if (Platform.OS === 'android') {
    // Before the question: Android 13 asks only for an app that has a channel.
    await N.setNotificationChannelAsync(CHANNEL_ID, { name: 'Inbox', importance: N.AndroidImportance.HIGH });
  }
  let permission = await N.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) permission = await N.requestPermissionsAsync();
  if (!permission.granted) return false;
  const { data } = await N.getDevicePushTokenAsync();
  await sendToken(request, String(data));
  return true;
}

/**
 * Stops the pushes on sign-out, as far as it can: the instance forgets the device, and the token is given up, so that
 * one the instance could not be told about stops working too.
 */
export async function forgetDevice(session: Session): Promise<void> {
  if (!pushBuilt()) return;
  const token = registered;
  registered = null;
  if (token) {
    await apiRequest(session.baseUrl, '/push/devices', {
      method: 'DELETE',
      body: { token },
      token: session.token,
    }).catch(() => undefined);
  }
  await notifications()
    .unregisterForNotificationsAsync()
    .catch(() => undefined);
}

/** The screen a tap goes to, or null: another workspace's, or nothing the app has a screen for. */
export function pushPath(data: Record<string, unknown> | undefined, workspaceId: string): string | null {
  if (data?.workspace_id !== workspaceId || typeof data.path !== 'string') return null;
  return /^\/(inbox|issues\/[A-Z0-9]+-\d+)$/.test(data.path) ? data.path : null;
}
