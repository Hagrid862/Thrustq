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
  /** Whether the browser says it has a connection (`navigator.onLine`). `false` is reliable; `true` is a hope. */
  isOnline(): boolean;
  /** Calls `change` when the connection goes or comes back (`offline` and `online`). Returns a function that stops it. */
  onConnectionChange(change: () => void): () => void;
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
    isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
    onConnectionChange(change) {
      window.addEventListener('online', change);
      window.addEventListener('offline', change);
      return () => {
        window.removeEventListener('online', change);
        window.removeEventListener('offline', change);
      };
    },
  };
}

const alwaysVisible: SyncEnvironment = {
  isVisible: () => true,
  onWake: () => () => {},
  isOnline: () => true,
  onConnectionChange: () => () => {},
};

/**
 * An environment a test drives: `hidden`, `wake()`, and `goOffline()` / `goOnline()`, which also wakes, as the
 * browser's `online` event does: wake-up and connection listeners run in the order they were added.
 */
export type ManualEnvironment = SyncEnvironment & {
  hidden: boolean;
  offline: boolean;
  wake(): void;
  goOffline(): void;
  goOnline(): void;
};

export function manualEnvironment(): ManualEnvironment {
  const listeners = new Set<() => void>();
  const connection = new Set<() => void>();
  /** Everything an `online` event reaches, in the order it was added. */
  const online = new Set<() => void>();
  const add = (to: Set<() => void>, listener: () => void) => {
    const added = () => listener();
    to.add(added);
    online.add(added);
    return () => {
      to.delete(added);
      online.delete(added);
    };
  };
  const environment: ManualEnvironment = {
    hidden: false,
    offline: false,
    isVisible: () => !environment.hidden,
    onWake: (wake) => add(listeners, wake),
    wake() {
      for (const listener of [...listeners]) listener();
    },
    isOnline: () => !environment.offline,
    onConnectionChange: (change) => add(connection, change),
    goOffline() {
      environment.offline = true;
      for (const listener of [...connection]) listener();
    },
    goOnline() {
      environment.offline = false;
      for (const listener of [...online]) listener();
    },
  };
  return environment;
}
