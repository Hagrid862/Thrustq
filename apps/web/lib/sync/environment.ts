/**
 * When the sync loop runs a round (sync-protocol.md, Overview; #167): on start, when the tab becomes visible or gets
 * focus, when the connection comes back, after each push and every 30 seconds while the tab is visible. No pull runs
 * while the tab is hidden; the first wake-up after it shows again catches up.
 */

export type SyncEnvironment = {
  /** Whether the tab is visible now. A hidden tab doesn't pull. */
  isVisible(): boolean;
  /**
   * Calls `wake` when a round is due outside the timer: the tab became visible, got focus, or the connection came
   * back. Returns a function that stops it.
   */
  onWake(wake: () => void): () => void;
};

/** Visibility, focus and `online` of this tab. Without a `document` (tests, a worker) it is always visible. */
export function browserEnvironment(): SyncEnvironment {
  if (typeof document === 'undefined' || typeof window === 'undefined') return alwaysVisible;
  return {
    isVisible: () => document.visibilityState !== 'hidden',
    onWake(wake) {
      const onVisibility = () => {
        if (document.visibilityState !== 'hidden') wake();
      };
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('focus', wake);
      window.addEventListener('online', wake);
      return () => {
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('focus', wake);
        window.removeEventListener('online', wake);
      };
    },
  };
}

const alwaysVisible: SyncEnvironment = { isVisible: () => true, onWake: () => () => {} };

/** An environment a test drives: `hidden` and `wake()`. */
export type ManualEnvironment = SyncEnvironment & { hidden: boolean; wake(): void };

export function manualEnvironment(): ManualEnvironment {
  const listeners = new Set<() => void>();
  const environment: ManualEnvironment = {
    hidden: false,
    isVisible: () => !environment.hidden,
    onWake(wake) {
      listeners.add(wake);
      return () => listeners.delete(wake);
    },
    wake() {
      for (const listener of listeners) listener();
    },
  };
  return environment;
}
