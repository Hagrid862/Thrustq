/** Whose web push this browser is set up for (#704). Apart from `push.ts` so that sign-out needn't load that. */
const KEY = 'thrustq:push';

export function pushOwner(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function rememberPushOwner(userId: string): void {
  try {
    localStorage.setItem(KEY, userId);
  } catch {
    // Storage blocked: push works until the session ends.
  }
}

export function forgetPushOwner(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: nothing was kept.
  }
}
