import { NEEDS_CONNECTION_TEXT, REFUSED_TEXT, RELOAD_TEXT } from './connection-guard';
import { useSyncStatus } from './provider';
import { needsReload } from './status';
import { useNotReadyText } from './use-not-ready';

/**
 * What a disabled online-only action says: it needs a connection (or `otherwise`, where a screen says more), or, once
 * sync has stopped until a reload, to reload (#671), since a connection would not help. The same for a change the server
 * refuses (#678).
 */
export function useNeedsConnectionText(otherwise: string = NEEDS_CONNECTION_TEXT): string {
  const { stopped } = useSyncStatus();
  if (stopped === 'refused') return REFUSED_TEXT;
  return needsReload(stopped) ? RELOAD_TEXT : otherwise;
}

/** Why nothing can be changed now: sync stopped until a reload, or the session is not confirmed yet. */
export function useCannotEditText(): string {
  return useNeedsConnectionText(useNotReadyText());
}
