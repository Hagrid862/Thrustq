import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, rows, WEB } from '../local-db/testing';
import { ISSUE, issueRows } from './issue-fixture';
import { Query, selectIsBlocked, selectIssueRelations } from './query';
import { ANA, BEN, OPS, WEBSITE } from './sidebar-fixture';
import { Store } from './store';

const A = ISSUE;
const B = id('d5');
const C = id('d6');
const SECRET = id('d7');

const issues = [
  ...issueRows.issue,
  { ...rows.issue(B, WEB, 43), title: 'Add dark mode' },
  { ...rows.issue(C, WEBSITE, 3), title: 'Update the footer' },
  { ...rows.issue(SECRET, OPS, 1), title: 'Secret plan' },
];

function storeWith(relations: SyncRow<'issue_relation'>[], patch: Partial<Record<string, SyncRow<'issue'>>> = {}) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      issue: issues.map((issue) => patch[issue.id] ?? issue),
      issue_relation: relations,
    });
    tx.setStatus('ready');
  });
  return store;
}

const relationsOf = (store: Store, issueId: string, userId: string) =>
  selectIssueRelations(new Query(store), issueId, userId).map((entry) => [entry.side, entry.issue.id]);

describe('selectIssueRelations', () => {
  it('reads each relation from the side of the issue asked', () => {
    const store = storeWith([
      rows.issueRelation(id('r1'), A, B, 'blocks'),
      rows.issueRelation(id('r2'), C, A, 'blocks'),
      rows.issueRelation(id('r3'), A, C, 'related'),
      rows.issueRelation(id('r4'), A, B, 'duplicate_of'),
    ]);
    expect(relationsOf(store, A, ANA).sort()).toEqual(
      [
        ['blocks', B],
        ['blocked_by', C],
        ['related', C],
        ['duplicate_of', B],
      ].sort(),
    );
    // The same rows, from the other end.
    expect(relationsOf(store, B, ANA).sort()).toEqual(
      [
        ['blocked_by', A],
        ['duplicated_by', A],
      ].sort(),
    );
    expect(relationsOf(store, C, ANA).sort()).toEqual(
      [
        ['blocks', A],
        ['related', A],
      ].sort(),
    );
  });

  it('leaves out a relation to an issue the copy does not hold', () => {
    const store = storeWith([rows.issueRelation(id('r1'), A, id('d99'), 'blocks')]);
    expect(relationsOf(store, A, ANA)).toEqual([]);
  });

  it('leaves out a relation to an issue in a project the person cannot see, but not for someone who can', () => {
    const store = storeWith([rows.issueRelation(id('r1'), A, SECRET, 'related')]);
    // Ben is in team Web, not in the private project Ops, though the copy holds its issue.
    expect(relationsOf(store, A, BEN)).toEqual([]);
    expect(relationsOf(store, A, ANA)).toEqual([['related', SECRET]]);
  });

  it('is empty without relations and for an issue with none', () => {
    expect(relationsOf(storeWith([]), A, ANA)).toEqual([]);
    expect(relationsOf(storeWith([rows.issueRelation(id('r1'), B, C)]), A, ANA)).toEqual([]);
  });
});

describe('selectIsBlocked', () => {
  const blocked = (store: Store, issueId = A, userId = ANA) => selectIsBlocked(new Query(store), issueId, userId);

  it('is true while a blocker is open, in any open status', () => {
    for (const status of ['backlog', 'todo', 'in_progress', 'in_review'] as const) {
      const store = storeWith([rows.issueRelation(id('r1'), B, A, 'blocks')], {
        [B]: { ...(issues[2] as SyncRow<'issue'>), status },
      });
      expect(blocked(store)).toBe(true);
    }
  });

  it('is false once every blocker is Done or Canceled', () => {
    for (const status of ['done', 'canceled'] as const) {
      const store = storeWith([rows.issueRelation(id('r1'), B, A, 'blocks')], {
        [B]: { ...(issues[2] as SyncRow<'issue'>), status },
      });
      expect(blocked(store)).toBe(false);
    }
  });

  it('is true when one of two blockers is still open', () => {
    const store = storeWith(
      [rows.issueRelation(id('r1'), B, A, 'blocks'), rows.issueRelation(id('r2'), C, A, 'blocks')],
      { [B]: { ...(issues[2] as SyncRow<'issue'>), status: 'done' } },
    );
    expect(blocked(store)).toBe(true);
  });

  it('is false for the blocking side, for related and duplicate relations, and for no relation', () => {
    const store = storeWith([
      rows.issueRelation(id('r1'), A, B, 'blocks'),
      rows.issueRelation(id('r2'), C, A, 'related'),
      rows.issueRelation(id('r3'), C, A, 'duplicate_of'),
    ]);
    expect(blocked(store)).toBe(false);
    expect(blocked(storeWith([]))).toBe(false);
  });

  it('does not count a blocker in a project the person cannot see', () => {
    const store = storeWith([rows.issueRelation(id('r1'), SECRET, A, 'blocks')]);
    expect(blocked(store, A, ANA)).toBe(true);
    expect(blocked(store, A, BEN)).toBe(false);
  });
});
