/**
 * The view optimistic mutators work on (`OptimisticMutators<SyncView>` in `@thrustq/shared`): the confirmed copy with the
 * optimistic writes of the layers before it. Writes go to an overlay, never to the confirmed copy, so a rebase only
 * throws the overlay away and replays the layers (ADR 0002, optimistic changes and rebase).
 */
import type { SyncEntity, SyncRow, SyncView } from '@thrustq/shared';
import type { AnyRow, ReadonlyTables } from './tables';

/** What an optimistic mutator reads and writes: `SyncView` of `@thrustq/shared`, which the mutators are typed against. */
export type StoreView = SyncView;

/** One queued mutation as the store replays it: `apply` runs its optimistic mutator on the view. */
export type OptimisticLayer = {
  /** The queue entry's `mutation_id`. */
  id: string;
  apply: (view: StoreView) => void;
};

/** Marks a row an optimistic write removed. */
export const DELETED = Symbol('deleted');

/** Optimistic writes on top of the confirmed copy, per entity. */
export type Overlay = Map<SyncEntity, Map<string, AnyRow | typeof DELETED>>;

export function overlayValue(overlay: Overlay, entity: SyncEntity, id: string): AnyRow | typeof DELETED | undefined {
  return overlay.get(entity)?.get(id);
}

function write(overlay: Overlay, entity: SyncEntity, id: string, value: AnyRow | typeof DELETED) {
  let table = overlay.get(entity);
  if (!table) {
    table = new Map();
    overlay.set(entity, table);
  }
  table.set(id, value);
}

/** Keys an overlay holds, as `[entity, id]`. */
export function* overlayKeys(overlay: Overlay): Iterable<[SyncEntity, string]> {
  for (const [entity, table] of overlay) for (const id of table.keys()) yield [entity, id];
}

/** `issue_id` → the IDs of the `issue_label` rows that may be its own: a row read under one of them says whether it is. */
type LabelIds = Map<string, Set<string>>;

function noteLabel(index: LabelIds, value: AnyRow | typeof DELETED): void {
  if (value === DELETED) return;
  const { id, issue_id } = value as unknown as SyncRow<'issue_label'>;
  const ids = index.get(issue_id);
  if (ids) ids.add(id);
  else index.set(issue_id, new Set([id]));
}

/**
 * Applies `layers` in order on top of `overlay` (changed in place) over `confirmed`. A layer that throws leaves no
 * write behind; its ID is returned. Each written key is added to `written`.
 */
export function replayLayers(
  confirmed: ReadonlyTables,
  overlay: Overlay,
  layers: readonly OptimisticLayer[],
  written: (entity: SyncEntity, id: string) => void,
): string[] {
  const failed: string[] = [];
  // Built at the first lookup and kept for the whole replay, so that a bulk label change reads the `issue_label` rows
  // once and not once per layer (#606). It only grows: `issueLabels` skips what was deleted or thrown away since.
  let labelIds: LabelIds | null = null;
  const indexLabels = (staged: Overlay): LabelIds => {
    if (labelIds) return labelIds;
    const index: LabelIds = new Map();
    for (const row of (confirmed.issue_label as ReadonlyMap<string, AnyRow>).values()) noteLabel(index, row);
    for (const source of [overlay, staged]) {
      for (const value of source.get('issue_label')?.values() ?? []) noteLabel(index, value);
    }
    labelIds = index;
    return index;
  };
  for (const layer of layers) {
    const staged: Overlay = new Map();
    const read = (entity: SyncEntity, id: string): AnyRow | undefined => {
      const value = overlayValue(staged, entity, id) ?? overlayValue(overlay, entity, id);
      if (value === DELETED) return undefined;
      return value ?? (confirmed[entity] as ReadonlyMap<string, AnyRow>).get(id);
    };
    const view: StoreView = {
      get: (entity, id) => read(entity, id) as SyncRow<typeof entity> | undefined,
      *rows(entity) {
        const seen = new Set<string>();
        for (const source of [staged.get(entity), overlay.get(entity)]) {
          for (const [id, value] of source ?? []) {
            if (seen.has(id)) continue;
            seen.add(id);
            if (value !== DELETED) yield value as SyncRow<typeof entity>;
          }
        }
        for (const [id, row] of confirmed[entity] as ReadonlyMap<string, SyncRow<typeof entity>>) {
          if (!seen.has(id)) yield row;
        }
      },
      *issueLabels(issueId) {
        for (const id of indexLabels(staged).get(issueId) ?? []) {
          const row = read('issue_label', id) as SyncRow<'issue_label'> | undefined;
          if (row?.issue_id === issueId) yield row;
        }
      },
      put: (entity, row) => {
        write(staged, entity, row.id, row as AnyRow);
        if (entity === 'issue_label' && labelIds) noteLabel(labelIds, row as AnyRow);
      },
      delete: (entity, id) => write(staged, entity, id, DELETED),
    };
    try {
      layer.apply(view);
    } catch {
      failed.push(layer.id);
      continue;
    }
    for (const [entity, id] of overlayKeys(staged)) {
      write(overlay, entity, id, overlayValue(staged, entity, id) as AnyRow | typeof DELETED);
      written(entity, id);
    }
  }
  return failed;
}
