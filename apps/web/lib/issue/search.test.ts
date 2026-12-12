import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, rows, WEB } from '../local-db/testing';
import { Query } from '../store';
import { KEYS, listRows, listStore, OPS_TASK } from '../store/list-fixture';
import { ANA, BEN, OPS, SECURITY, sidebarRows } from '../store/sidebar-fixture';
import { Store } from '../store/store';
import { slowdown, timeCalibration } from '../testing/budget';
import { ISSUE_JUMP_LIMIT, searchIssues } from './search';

const search = (userId: string, text: string, options?: { limit?: number }, store = listStore()) =>
  searchIssues(new Query(store), userId, text, options).map((hit) => hit.key);

describe('searchIssues', () => {
  it('finds an issue by its current ID, in any case', () => {
    expect(search(BEN, 'WEB-1')).toEqual(['WEB-1']);
    expect(search(BEN, 'web-2')).toEqual(['WEB-2']);
    expect(search(BEN, '  Sec-1 ')).toEqual(['SEC-1']);
  });

  it('finds issues by the start of an ID, and by a number alone', () => {
    expect(search(BEN, 'web-').sort()).toEqual(['WEB-1', 'WEB-2']);
    expect(search(BEN, 'we')).toEqual([]);
    // The number: every project's issue 1.
    expect(search(BEN, '1').sort()).toEqual(['OLD-1', 'SEC-1', 'SITE-1', 'WEB-1']);
    expect(search(BEN, '2')).toEqual(['WEB-2']);
  });

  it('puts an exact ID before a longer one', () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: [11, 1, 12].map((number, i) => ({
          ...rows.issue(id(`d${i + 20}`), WEB, number),
          title: `Number ${number}`,
        })),
      }),
    );
    expect(search(BEN, 'web-1', undefined, store)).toEqual(['WEB-1', 'WEB-11', 'WEB-12']);
  });

  it('finds issues by words of the title, ignoring case and accents', () => {
    expect(search(BEN, 'login')).toEqual(['WEB-1']);
    expect(search(BEN, 'LOGIN')).toEqual(['WEB-1']);
    expect(search(BEN, 'the').sort()).toEqual(['WEB-1', 'WEB-2']);
    expect(search(BEN, 'quarter plan')).toEqual(['WEB-2']);
    expect(search(BEN, 'quarter xyz')).toEqual([]);
    const accented = new Store();
    accented.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: [{ ...rows.issue(id('d30'), WEB, 5), title: 'Łódź café' }],
      }),
    );
    expect(search(BEN, 'lodz cafe', undefined, accented)).toEqual(['WEB-5']);
  });

  it('ranks a title that starts with the text, then words that start, then anywhere', () => {
    const store = new Store();
    const titles = ['Fix the login', 'Login page', 'Relogin loop'];
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: titles.map((title, i) => ({ ...rows.issue(id(`d${i + 40}`), WEB, i + 1), title })),
      }),
    );
    expect(search(BEN, 'login', undefined, store)).toEqual(['WEB-2', 'WEB-1', 'WEB-3']);
  });

  it('lists the most recently updated first among equal matches', () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: [
          { ...rows.issue(id('d50'), WEB, 1), title: 'Old one', updated_at: '2026-12-01T00:00:00.000Z' },
          { ...rows.issue(id('d51'), WEB, 2), title: 'Old two', updated_at: '2026-12-09T00:00:00.000Z' },
        ],
      }),
    );
    expect(search(BEN, 'old', undefined, store)).toEqual(['WEB-2', 'WEB-1']);
  });

  it('finds nothing for an empty text', () => {
    expect(search(BEN, '')).toEqual([]);
    expect(search(BEN, '   ')).toEqual([]);
  });

  it('never lists an issue the person cannot see, though the copy holds it', () => {
    // OPS-1 is in a private project Ben is not in, APP-1 in a team he is not in: both are rows of the copy.
    expect(listRows.issue.map((row) => row.title)).toEqual(
      expect.arrayContaining(['Restore the backup', 'Ship the app']),
    );
    expect(search(BEN, 'backup')).toEqual([]);
    expect(search(BEN, 'ops-1')).toEqual([]);
    expect(search(BEN, 'app')).toEqual([]);
    // The same rows are all there for the owner.
    expect(search(ANA, 'backup')).toEqual(['OPS-1']);
    expect(search(ANA, 'app-1')).toEqual(['APP-1']);
  });

  it('lists nothing for someone who is not a current member', () => {
    expect(search(sidebarRows.user[3]?.id as string, 'login')).toEqual([]);
  });

  describe('old IDs (D4)', () => {
    // Rotate keys (SEC-1) was WEB-9 before it moved to Security; Restore the backup (OPS-1) was WEB-8, and Ben may not
    // see Ops. Both keep an alias for their current key too, as the server writes them.
    const moved = () =>
      listStore({
        issue_alias: [
          rows.alias(id('e90'), KEYS, WEB, 9),
          rows.alias(id('e91'), KEYS, SECURITY, 1),
          rows.alias(id('e92'), OPS_TASK, WEB, 8),
          rows.alias(id('e93'), OPS_TASK, OPS, 1),
        ],
      } as never);
    const found = (userId: string, text: string, store = moved()) =>
      searchIssues(new Query(store), userId, text).map((hit) => ({ key: hit.key, movedFrom: hit.movedFrom }));

    it('finds the issue by an old ID and says where it moved to', () => {
      expect(found(BEN, 'web-9')).toEqual([{ key: 'SEC-1', movedFrom: 'WEB-9' }]);
      expect(found(BEN, '  WEB-9 ')).toEqual([{ key: 'SEC-1', movedFrom: 'WEB-9' }]);
    });

    it('does not say "moved" for a current ID, including one an alias row also holds', () => {
      expect(found(BEN, 'sec-1')).toEqual([{ key: 'SEC-1', movedFrom: undefined }]);
    });

    it('puts the old ID on top and still lists the issue only once', () => {
      const store = moved();
      store.batch((tx) =>
        tx.addLayers([
          // A title that holds the old ID's text: the issue is a title hit as well as an old-ID hit.
          {
            id: 'm1',
            apply: (view) => view.put('issue', { ...(listRows.issue[1] as SyncRow<'issue'>), title: 'web-9 notes' }),
          },
        ]),
      );
      const hits = found(BEN, 'web-9', store);
      expect(hits).toEqual([{ key: 'SEC-1', movedFrom: 'WEB-9' }]);
    });

    it('needs the whole old ID, and an unknown one finds nothing', () => {
      expect(found(BEN, 'web-')).toEqual(expect.not.arrayContaining([{ key: 'SEC-1', movedFrom: 'WEB-9' }]));
      expect(found(BEN, 'web-90')).toEqual([]);
      expect(found(BEN, 'nope-9')).toEqual([]);
    });

    it('never reveals an issue the person cannot see by its old ID', () => {
      expect(found(BEN, 'web-8')).toEqual([]);
      // The owner sees every project.
      expect(found(ANA, 'web-8')).toEqual([{ key: 'OPS-1', movedFrom: 'WEB-8' }]);
    });

    it('finds nothing by an old ID once the issue left the copy', () => {
      const store = moved();
      store.batch((tx) => tx.addLayers([{ id: 'm2', apply: (view) => view.delete('issue', KEYS) }]));
      expect(found(BEN, 'web-9', store)).toEqual([]);
    });
  });

  it('finds an issue created offline, by title, with WEB-? as its ID', () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({ ...sidebarRows, issue: [{ ...rows.issue(id('d60'), WEB, 0), title: 'Drafted offline' }] }),
    );
    expect(search(BEN, 'drafted', undefined, store)).toEqual(['WEB-?']);
    expect(search(BEN, 'web-', undefined, store)).toEqual([]);
  });

  it('follows a title change and a removed issue in the copy', () => {
    const store = listStore();
    const target = listRows.issue[0] as SyncRow<'issue'>;
    expect(search(BEN, 'login', undefined, store)).toEqual(['WEB-1']);
    store.batch((tx) =>
      tx.addLayers([{ id: 'm1', apply: (view) => view.put('issue', { ...target, title: 'Fix the sign-in' }) }]),
    );
    expect(search(BEN, 'login', undefined, store)).toEqual([]);
    expect(search(BEN, 'sign-in', undefined, store)).toEqual(['WEB-1']);
    store.batch((tx) => tx.addLayers([{ id: 'm2', apply: (view) => view.delete('issue', target.id) }]));
    expect(search(BEN, 'sign-in', undefined, store)).toEqual([]);
  });

  it('returns at most the limit', () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: Array.from({ length: 50 }, (_, i) => ({ ...rows.issue(id(`d${i + 100}`), WEB, i + 1), title: 'Same' })),
      }),
    );
    expect(search(BEN, 'same', undefined, store)).toHaveLength(ISSUE_JUMP_LIMIT);
    expect(search(BEN, 'same', { limit: 3 }, store)).toHaveLength(3);
  });
});

describe('searchIssues with 1,000 issues', () => {
  /** A laptop needs about 1 ms (a first call about 5, folding every title); the bound is generous for CI. */
  const BUDGET_MS = 50;
  const RUNS = 7;

  it('answers well within the time of a keystroke, a first call too', () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: Array.from({ length: 1_000 }, (_, i) => ({
          ...rows.issue(id(`1${i.toString(16).padStart(5, '0')}`), WEB, i + 1),
          title: `Rework the ${['billing', 'sign-in', 'board', 'search', 'import'][i % 5]} flow, part ${i}`,
        })),
      }),
    );
    const texts = ['r', 're', 'rework', 'rework bill', 'web-5', '42', 'zzz'];
    const calibration: number[] = [];
    const first: number[] = [];
    const warm: number[] = [];
    for (let run = 0; run < RUNS; run++) {
      calibration.push(timeCalibration());
      // A new row object each run would be a cold cache; a fresh `Query` alone doesn't clear it, so time the first
      // call on rows no earlier run has seen.
      const fresh = new Store();
      fresh.batch((tx) =>
        tx.replaceConfirmed({
          ...sidebarRows,
          issue: (store.rows('issue') as SyncRow<'issue'>[]).map((row) => ({ ...row })),
        }),
      );
      let start = performance.now();
      searchIssues(new Query(fresh), BEN, texts[0] as string);
      first.push(performance.now() - start);
      start = performance.now();
      for (const text of texts) searchIssues(new Query(fresh), BEN, text);
      warm.push((performance.now() - start) / texts.length);
    }
    const factor = slowdown(calibration);
    console.info(
      `search over 1,000 issues: first call ${Math.min(...first).toFixed(1)} ms, later calls ${Math.min(...warm).toFixed(2)} ms each (bound ${BUDGET_MS * factor} ms)`,
    );
    expect(Math.min(...first)).toBeLessThan(BUDGET_MS * factor);
    expect(Math.min(...warm)).toBeLessThan(BUDGET_MS * factor);
    expect(searchIssues(new Query(store), BEN, 'rework')).toHaveLength(ISSUE_JUMP_LIMIT);
  });
});
