/**
 * `upgrade_required` on the web: reload once to get the new code (sync-protocol.md, `upgrade_required`), and never
 * loop. A marker in `sessionStorage` (per tab, survives the reload) says a reload for an upgrade already happened; a
 * second `upgrade_required` with the marker set doesn't reload again. The marker is cleared by the first answer that
 * isn't `upgrade_required`, so a later upgrade reloads again.
 */
import { safeReportError } from '../report-error';

export const UPGRADE_RELOAD_KEY = 'thrustq:upgrade-reload';

/** A field that holds typed text hands it over when this fires: the local database is about to close (#580). */
export const HAND_OVER_EVENT = 'thrustq:hand-over';

/** A form that is open and not sent keeps itself when this fires: the page is about to load again (`use-kept-form`). */
export const KEEP_FORMS_EVENT = 'thrustq:keep-forms';

/** Sent before a load the app makes itself. Writes nothing to the local database. */
export function askToKeepForms(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(KEEP_FORMS_EVENT));
}

/** Sent while the queue still takes writes. What it takes survives the upgrade. */
export function askForUnsavedText(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(HAND_OVER_EVENT));
  askToKeepForms();
}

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
  const failure = `The server needs sync protocol ${minProtocolVersion} and a reload didn't bring it; sync stopped`;
  return reloadOnce(String(minProtocolVersion), failure, options);
}

/**
 * A newer build in another tab upgraded the local database (#580): the same one reload, for the same reason, a tab
 * still running old code.
 */
export function reloadForNewerCopy(options: UpgradeOptions = {}): boolean {
  const failure = "The local database is from a newer build and a reload didn't bring it";
  return reloadOnce('local-database', failure, options);
}

function reloadOnce(marker: string, failure: string, options: UpgradeOptions): boolean {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const reload = options.reload ?? (() => window.location.reload());
  try {
    if (!storage || storage.getItem(UPGRADE_RELOAD_KEY) !== null) {
      safeReportError(new Error(failure));
      return false;
    }
    storage.setItem(UPGRADE_RELOAD_KEY, marker);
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
