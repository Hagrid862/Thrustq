/**
 * When the sync loop runs a round (sync-protocol.md, Overview; #167): on start, when the tab becomes visible or gets
 * focus, when the connection comes back, after each push, when the server says the person's rows have changed
 * (Live updates) and every 30 seconds while the tab is visible. No pull runs while the tab is hidden; the first wake-up
 * after it shows again catches up.
 */
import { LIVE_PATH } from '@thrustq/shared';

/** How long before a refused event stream is asked for again. */
const REOPEN_MS = 30_000;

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
  /**
   * Calls `changed` when the server says the person's own rows in the workspace have changed, such as a new
   * notification, while the tab is visible. Returns a function that stops it.
   */
  watchServer(workspaceId: string, changed: () => void): () => void;
};

/**
 * One event stream while the tab is visible: a hidden one pulls nothing, so it holds no connection open. The pull for
 * what changed before the stream opened is the one the start or the wake-up runs.
 */
function watchEvents(workspaceId: string, changed: () => void): () => void {
  if (typeof EventSource === 'undefined') return () => {};
  let source: EventSource | null = null;
  let reopen: ReturnType<typeof setTimeout> | null = null;
  const close = () => {
    if (reopen !== null) clearTimeout(reopen);
    reopen = null;
    source?.close();
    source = null;
  };
  const open = () => {
    if (source || document.visibilityState === 'hidden') return;
    close();
    const opened = new EventSource(`${LIVE_PATH}?workspace_id=${encodeURIComponent(workspaceId)}`);
    /** The connection was lost: what changed meanwhile was told to nobody. */
    let lost = false;
    opened.addEventListener('ready', () => {
      if (lost) changed();
      lost = false;
    });
    opened.addEventListener('changed', () => changed());
    opened.addEventListener('error', () => {
      lost = true;
      // The browser reopens a lost connection itself; a refused one it gives up on.
      if (opened.readyState !== EventSource.CLOSED) return;
      close();
      reopen = setTimeout(() => {
        reopen = null;
        open();
      }, REOPEN_MS);
    });
    source = opened;
  };
  const onVisibility = () => (document.visibilityState === 'hidden' ? close() : open());
  document.addEventListener('visibilitychange', onVisibility);
  open();
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    close();
  };
}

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
    watchServer: watchEvents,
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
  watchServer: () => () => {},
};

/**
 * An environment a test drives: `hidden`, `wake()`, `serverChanged()`, and `goOffline()` / `goOnline()`, which also
 * wakes, as the browser's `online` event does: wake-up and connection listeners run in the order they were added.
 */
export type ManualEnvironment = SyncEnvironment & {
  hidden: boolean;
  offline: boolean;
  wake(): void;
  /** The workspaces whose server events are being watched. */
  readonly watched: string[];
  /** The server says the person's rows have changed. */
  serverChanged(): void;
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
  const server = new Set<{ workspaceId: string; changed: () => void }>();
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
    watchServer(workspaceId, changed) {
      const watcher = { workspaceId, changed };
      server.add(watcher);
      return () => server.delete(watcher);
    },
    get watched() {
      return [...server].map((watcher) => watcher.workspaceId);
    },
    serverChanged() {
      for (const watcher of [...server]) watcher.changed();
    },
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
