/**
 * The labels of an issue as a replay reads them (#606): `issueLabels` answers from an index, and it must say what a read
 * of every `issue_label` row would say. The first test runs the same mutations through the store and through a view that
 * does read every row, and expects the same rows.
 */
import {
  type OfflineMutationName,
  optimisticMutators,
  type SyncEntity,
  type SyncRow,
  type SyncView,
} from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { ANA, id, rows, WEB, WORKSPACE } from '../local-db/testing';
import { Store } from './store';
import type { OptimisticLayer } from './view';

const AT = '2026-12-22T09:00:00.000Z';
const ISSUES = [1, 2, 3, 4].map((n) => id(`d${n}`));
/** Issues only `issue.create` makes. */
const NEW_ISSUES = [5, 6].map((n) => id(`d${n}`));
const LABELS = [1, 2, 3].map((n) => id(`f${n}`));

const link = (rowId: string, issueId: string, labelId: string): SyncRow<'issue_label'> => ({
  ...rows.issueLabel(rowId, issueId),
  label_id: labelId,
});

function mutation(mutationId: string, name: OfflineMutationName, args: object): OptimisticLayer {
  const mutator = optimisticMutators[name] as (view: SyncView, args: unknown, context: unknown) => void;
  const context = { userId: ANA, workspaceId: WORKSPACE, mutationId, at: AT, result: null };
  return { id: mutationId, apply: (view) => mutator(view, args, context) };
}

type Tables = Map<SyncEntity, Map<string, SyncRow>>;

/** The plainest view there is: a copy of the tables per layer, and every lookup reads the whole table. */
function replayByScanning(confirmed: Tables, layers: readonly OptimisticLayer[]): Tables {
  let tables = confirmed;
  for (const layer of layers) {
    const copy: Tables = new Map([...tables].map(([entity, table]) => [entity, new Map(table)]));
    const table = (entity: SyncEntity) => {
      let found = copy.get(entity);
      if (!found) {
        found = new Map();
        copy.set(entity, found);
      }
      return found;
    };
    const view: SyncView = {
      get: (entity, rowId) => table(entity).get(rowId) as never,
      rows: (entity) => [...table(entity).values()] as never,
      issueLabels: (issueId) =>
        ([...table('issue_label').values()] as SyncRow<'issue_label'>[]).filter((row) => row.issue_id === issueId),
      put: (entity, row) => void table(entity).set(row.id, row),
      delete: (entity, rowId) => void table(entity).delete(rowId),
    };
    try {
      layer.apply(view);
      tables = copy;
    } catch {
      // A layer that throws leaves nothing.
    }
  }
  return tables;
}

/** Random numbers in `[0, 1)` from a seed, so a failure repeats. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

function scenario(seed: number) {
  const random = seeded(seed);
  const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)] as T;
  const issues = ISSUES.map((issueId, n) => rows.issue(issueId, WEB, n + 1));
  const links = ISSUES.flatMap((issueId, i) =>
    LABELS.filter(() => random() < 0.4).map((labelId) => link(id(`e${i}${labelId.slice(-2)}`), issueId, labelId)),
  );
  const layers = Array.from({ length: 40 }, (_, n): OptimisticLayer => {
    const mutationId = id(`9${n.toString(16).padStart(4, '0')}`);
    const issueId = pick([...ISSUES, ...NEW_ISSUES]);
    const labelId = pick(LABELS);
    const args = { issue_id: issueId, label_id: labelId };
    const roll = random();
    if (roll < 0.35) return mutation(mutationId, 'issue.add_label', args);
    if (roll < 0.65) return mutation(mutationId, 'issue.remove_label', args);
    if (roll < 0.75) {
      return mutation(mutationId, 'issue.create', {
        id: pick(NEW_ISSUES),
        project_id: WEB,
        title: 'New',
        // Twice the same label: the second finds the first, written by this same layer.
        label_ids: [labelId, pick(LABELS), labelId],
      });
    }
    const remove = mutation(mutationId, 'issue.remove_label', args);
    const add = mutation(mutationId, 'issue.add_label', args);
    const throws = roll < 0.88;
    return {
      id: mutationId,
      apply: (view) => {
        remove.apply(view);
        add.apply(view);
        add.apply(view);
        if (throws) throw new Error('A layer that fails after writing');
      },
    };
  });
  return { random, issues, links, layers };
}

const sorted = (list: Iterable<SyncRow>) => [...list].sort((a, b) => a.id.localeCompare(b.id));

function expectSame(store: Store, scanned: Tables) {
  for (const entity of ['issue', 'issue_label'] as const) {
    expect(sorted(store.rows(entity))).toEqual(sorted(scanned.get(entity)?.values() ?? []));
  }
}

const confirmedOf = (issues: readonly SyncRow[], links: readonly SyncRow[]): Tables =>
  new Map([
    ['issue', new Map(issues.map((row) => [row.id, row]))],
    ['issue_label', new Map(links.map((row) => [row.id, row]))],
  ]);

describe('the labels of an issue in a replay', () => {
  it.each(Array.from({ length: 30 }, (_, n) => n + 1))(
    'gives the rows a read of every row gives, as layers come, go and meet a pull (seed %i)',
    (seed) => {
      const { random, issues, links, layers } = scenario(seed);
      const store = new Store();
      store.batch((tx) => tx.replaceConfirmed({ issue: issues, issue_label: links }));

      // Appended in chunks, so later ones replay on an overlay that already holds labels.
      for (let next = 0; next < layers.length; ) {
        const size = 1 + Math.floor(random() * 12);
        store.batch((tx) => tx.addLayers(layers.slice(next, next + size)));
        next += size;
        expectSame(store, replayByScanning(confirmedOf(issues, links), layers.slice(0, next)));
      }

      const kept = layers.filter(() => random() < 0.6);
      store.batch((tx) => tx.removeLayers(layers.filter((layer) => !kept.includes(layer)).map((layer) => layer.id)));
      expectSame(store, replayByScanning(confirmedOf(issues, links), kept));

      // A pull: one confirmed link gone, one now of another issue, one new.
      const [gone, moved, ...rest] = links;
      const added = link(id('eeee'), ISSUES[0] as string, LABELS[2] as string);
      const pulled = [...rest, added, ...(moved ? [{ ...moved, issue_id: ISSUES[3] as string }] : [])];
      store.batch((tx) => {
        if (gone) tx.deleteConfirmed('issue_label', gone.id);
        if (moved) tx.putConfirmed('issue_label', { ...moved, issue_id: ISSUES[3] as string });
        tx.putConfirmed('issue_label', added);
      });
      expectSame(store, replayByScanning(confirmedOf(issues, pulled), kept));
    },
  );
});
