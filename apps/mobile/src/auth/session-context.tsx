import { useToastManager } from '@lurtia/lurt-native';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ApiError, apiRequest, type RequestOptions } from '../api/client';
import { clearSession, loadSession, type Session, saveSession } from './session-storage';
import { revokeSessionToken } from './sign-in';

interface SessionState {
  /** `undefined` while the Keychain is read. */
  session: Session | null | undefined;
  signIn: (session: Session) => Promise<void>;
  signOut: () => Promise<void>;
  /** Forgets the session without calling the server: the token no longer works. */
  drop: () => Promise<void>;
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const queries = useQueryClient();
  const toasts = useToastManager();

  useEffect(() => {
    loadSession()
      .catch(() => null)
      .then(setSession);
  }, []);

  const signIn = useCallback(
    async (next: Session) => {
      queries.clear();
      await saveSession(next);
      setSession(next);
    },
    [queries],
  );

  const drop = useCallback(async () => {
    await clearSession();
    setSession(null);
    queries.clear();
  }, [queries]);

  const signOut = useCallback(async () => {
    if (!session) return;
    const revoked = await revokeSessionToken(session);
    await drop();
    if (!revoked) {
      toasts.add({
        type: 'warning',
        title: 'Signed out on this device only',
        description: 'Revoke the token in Settings, API tokens, of the web app.',
      });
    }
  }, [session, drop, toasts]);

  const value = useMemo(() => ({ session, signIn, signOut, drop }), [session, signIn, signOut, drop]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession needs a SessionProvider');
  return value;
}

/** For screens behind the sign-in: the session and requests made with its token. A `401` signs the person out. */
export function useApi() {
  const { session, drop } = useSession();
  const toasts = useToastManager();
  if (!session) throw new Error('useApi needs a signed-in person');

  const request = useCallback(
    async <T,>(path: string, options: Omit<RequestOptions, 'token' | 'cookies'> = {}): Promise<T> => {
      try {
        return await apiRequest<T>(session.baseUrl, path, { ...options, token: session.token });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          toasts.add({ id: 'signed-out', type: 'warning', title: 'You were signed out. Sign in again.' });
          await drop();
        }
        throw error;
      }
    },
    [session, drop, toasts],
  );

  return useMemo(
    () => ({
      request,
      session,
      workspace: `/workspaces/${session.workspace.id}`,
      canWrite: session.scope === 'read_write',
    }),
    [request, session],
  );
}
