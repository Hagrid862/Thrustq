import type { SyncStatus } from '../sync/status';

/**
 * What a project's list shows (F9, prototypes.md "States", #189). `list` is the one state with issues; the
 * others replace it.
 *
 * - `loading`: nothing to show yet. The skeleton, which draws itself only after 150 ms.
 * - `not-found`: the copy has had its first pull and the project isn't in it, or the person can't see it (the same
 *   page for both, D3).
 * - `offline`, `error`: the project isn't on this device and can't be fetched now.
 * - `empty`: the project has no issues.
 * - `no-results`: it has issues and the filters hide all of them.
 */
export type ProjectViewState =
  | { kind: 'loading' }
  | { kind: 'not-found' }
  | { kind: 'offline' }
  | { kind: 'error' }
  | { kind: 'empty' }
  | { kind: 'no-results' }
  | { kind: 'list' };

export type ProjectViewInputs = {
  /** The local copy is open for a person. */
  identified: boolean;
  /** The store has read the local database once. */
  storeReady: boolean;
  /** The project the address names is in the copy and visible to the person. */
  projectFound: boolean;
  sync: Pick<SyncStatus, 'state' | 'stopped' | 'hasCopy'>;
  /** Issues in the project, in every status. */
  issueCount: number;
  /** Whether any filter is set (the filters panel arrives with #122). */
  filtersActive?: boolean;
  /** Issues left after the filters; only read while `filtersActive`. */
  matchingCount?: number;
};

/** One place that decides the screen, so each state is tested without rendering. */
export function projectViewState(inputs: ProjectViewInputs): ProjectViewState {
  const { identified, storeReady, projectFound, sync, issueCount } = inputs;

  if (!identified || !storeReady) {
    // No copy at all and no connection: nothing will arrive on its own, so don't leave a skeleton running.
    return !identified && sync.state === 'offline' ? { kind: 'offline' } : { kind: 'loading' };
  }

  if (!projectFound) {
    // A row missing from a copy that has had its first pull is really missing; before that it may be on its way.
    // While changes are being pushed or the copy catches up it may be on its way too: a project just created (#181)
    // is in the copy only once the pull after its push has landed (the engine reports `syncing` until then), so wait
    // for that instead of saying Not found. The price: a mistyped prefix shows the skeleton, not Not found, while any
    // change is pending or a pull is catching up.
    if (sync.hasCopy) return sync.state === 'syncing' ? { kind: 'loading' } : { kind: 'not-found' };
    if (sync.stopped !== null || sync.state === 'error') return { kind: 'error' };
    if (sync.state === 'offline') return { kind: 'offline' };
    return { kind: 'loading' };
  }

  if (issueCount === 0) return { kind: 'empty' };
  if (inputs.filtersActive && (inputs.matchingCount ?? issueCount) === 0) return { kind: 'no-results' };
  return { kind: 'list' };
}
