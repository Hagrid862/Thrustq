/**
 * `upgrade_required` on the web: reload once to get the new code (sync-protocol.md, `upgrade_required`), and never
 * loop. A marker in `sessionStorage` (per tab, survives the reload) says a reload for an upgrade already happened; a
 * second `upgrade_required` with the marker set doesn't reload again. The marker is cleared by the first answer that
 * isn't `upgrade_required`, so a later upgrade reloads again.
 */
import { safeReportError } from '../report-error';

export const UPGRADE_RELOAD_KEY = 'thrustq:upgrade-reload';

type UpgradeOptions = {
  /** Defaults to `sessionStorage`. `null`: no storage (blocked), which never reloads, so it can't loop. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  reload?: () => void;
};

function defaultStorage(): UpgradeOptions['storage'] {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** Reloads the page unless this tab already reloaded for an upgrade. Returns whether it reloaded. */
export function reloadForUpgrade(minProtocolVersion: number, options: UpgradeOptions = {}): boolean {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const reload = options.reload ?? (() => window.location.reload());
  try {
    if (!storage || storage.getItem(UPGRADE_RELOAD_KEY) !== null) {
      safeReportError(
        new Error(`The server needs sync protocol ${minProtocolVersion} and a reload didn't bring it; sync stopped`),
      );
      return false;
    }
    storage.setItem(UPGRADE_RELOAD_KEY, String(minProtocolVersion));
  } catch (error) {
    safeReportError(error);
    return false;
  }
  reload();
  return true;
}

/** Called after an answer that isn't `upgrade_required`: the next upgrade may reload again. */
export function clearUpgradeReload(options: Pick<UpgradeOptions, 'storage'> = {}): void {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  try {
    storage?.removeItem(UPGRADE_RELOAD_KEY);
  } catch {
    // Storage blocked: nothing was stored either.
  }
}
