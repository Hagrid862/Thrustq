import { type SyncEntity, type SyncRow, syncEntities } from '@thrustq/shared';

/** One map per synced entity, rows by ID. Rows are never changed in place: a change is a new object. */
export type Tables = { [E in SyncEntity]: Map<string, SyncRow<E>> };

/** Read access to `Tables`. */
export type ReadonlyTables = { readonly [E in SyncEntity]: ReadonlyMap<string, SyncRow<E>> };

/** Rows per entity, e.g. as read from the local database. Missing entities are empty. */
export type TableRows = { readonly [E in SyncEntity]?: Iterable<SyncRow<E>> };

/** Any row; for code that handles every entity alike. */
export type AnyRow = SyncRow & Record<string, unknown>;

export function emptyTables(): Tables {
  return Object.fromEntries(syncEntities.map((entity) => [entity, new Map()])) as Tables;
}

/** An entity's map without its row type, for code that handles every entity alike. */
export function tableOf(tables: Tables, entity: SyncEntity): Map<string, AnyRow>;
export function tableOf(tables: ReadonlyTables, entity: SyncEntity): ReadonlyMap<string, AnyRow>;
export function tableOf(tables: ReadonlyTables, entity: SyncEntity): ReadonlyMap<string, AnyRow> {
  return tables[entity] as ReadonlyMap<string, AnyRow>;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  // Nested values (`activity_event.data`, `saved_view.filters`) are small JSON.
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether two rows hold the same values, so a replay that rebuilt a row equal to the old one changes nothing. */
export function sameRow(a: AnyRow, b: AnyRow): boolean {
  if (a === b) return true;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}
