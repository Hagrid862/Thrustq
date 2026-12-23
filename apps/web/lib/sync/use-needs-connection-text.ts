import { NEEDS_CONNECTION_TEXT, RELOAD_TEXT } from './connection-guard';
import { useSyncStatus } from './provider';
import { needsReload } from './status';

/**
 * What a disabled online-only action says: it needs a connection, or, once sync has stopped until a reload, to reload
 * (#671), since a connection would not help.
 */
export function useNeedsConnectionText(): string {
  return needsReload(useSyncStatus().stopped) ? RELOAD_TEXT : NEEDS_CONNECTION_TEXT;
}
