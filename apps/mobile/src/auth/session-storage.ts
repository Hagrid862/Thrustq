import type { ApiTokenScope } from '@thrustq/shared';
import * as SecureStore from 'expo-secure-store';

/** Everything the app keeps about a signed-in person. The token is why it lives in the Keychain / Keystore. */
export interface Session {
  baseUrl: string;
  token: string;
  /** True when the app made the token, so signing out revokes it. */
  ownsToken: boolean;
  scope: ApiTokenScope;
  workspace: { id: string; name: string };
  user: { id: string; email: string; name: string | null };
}

const SESSION_KEY = 'thrustq.session';
/** Kept after sign-out, so the next sign-in starts with the same instance. */
const LAST_URL_KEY = 'thrustq.last-url';

/** Readable only while the device is unlocked, and never restored to another device. */
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export async function loadSession(): Promise<Session | null> {
  const stored = await SecureStore.getItemAsync(SESSION_KEY, OPTIONS);
  if (!stored) return null;
  try {
    const session = JSON.parse(stored) as Partial<Session>;
    return session.baseUrl && session.token && session.workspace && session.user ? (session as Session) : null;
  } catch {
    return null;
  }
}

export async function saveSession(session: Session): Promise<void> {
  await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session), OPTIONS);
  await SecureStore.setItemAsync(LAST_URL_KEY, session.baseUrl, OPTIONS);
}

export async function clearSession(): Promise<void> {
  await SecureStore.deleteItemAsync(SESSION_KEY, OPTIONS);
}

export async function loadLastUrl(): Promise<string> {
  return (await SecureStore.getItemAsync(LAST_URL_KEY, OPTIONS)) ?? '';
}
