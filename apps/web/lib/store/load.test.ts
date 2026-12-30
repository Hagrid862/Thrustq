import { describe, expect, it } from 'vitest';
import { applyPullChanges, openLocalDatabase, type QueueEntry } from '../local-db';
import { ANA, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { LOAD_SLICE, loadStore } from './load';
import { Query, Selection } from './query';
import { Store } from './store';

const ISSUE = id('d1');
const COMMENT = id('e1');
const EVENT = id('f1');

async function copyOf(...changes: ReturnType<typeof upsert>[]) {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  await applyPullChanges(db, pull('7', [upsert('project', rows.project(WEB, 'WEB')), ...changes]), {
    resultMarkAtSend: 0,
  });
  return db;
}

const history = () => [
  upsert('issue', rows.issue(ISSUE, WEB, 1)),
  upsert('comment', rows.comment(COMMENT, ISSUE)),
  upsert('activity_event', rows.event(EVENT, ISSUE)),
];

describe('loadStore in two steps', () => {
  it('is ready with the issues before the comments and Activity are read, and says so', async () => {
    useFreshIndexedDb();
    const db = await copyOf(...history());
    const store = new Store();
    const comments = new Selection(store, (query) => query.ids('commentsByIssue', ISSUE));
    let notified = 0;
    comments.subscribe(() => notified++);
    expect(comments.getSnapshot()).toEqual([]);
    const shown: unknown[] = [];

    await loadStore(store, db, undefined, (state) => {
      shown.push({
        cursor: state.cursor,
        status: store.status,
        partial: store.partial,
        issue: store.row('issue', ISSUE)?.number,
        comment: store.row('comment', COMMENT),
        event: store.row('activity_event', EVENT),
      });
    });

    expect(shown).toEqual([
      { cursor: '7', status: 'ready', partial: true, issue: 1, comment: undefined, event: undefined },
    ]);
    expect(store.partial).toBe(false);
    expect(store.row('activity_event', EVENT)).toBeDefined();
    expect(comments.getSnapshot()).toEqual([COMMENT]);
    expect(notified).toBeGreaterThan(0);
    expect(new Query(store).rows('comment')).toHaveLength(1);
  });

  it('applies a queued change to a comment once the comments are in', async () => {
    useFreshIndexedDb();
    const db = await copyOf(...history());
    const store = new Store();
    await db.queue.add({ mutation_id: id('99') } as QueueEntry);

    await loadStore(store, db, (queue) =>
      queue.map((entry) => ({
        id: entry.mutation_id,
        apply: (view) => {
          const comment = view.get('comment', COMMENT);
          if (comment) view.put('comment', { ...comment, body: 'Edited offline' });
        },
      })),
    );

    expect(store.row('comment', COMMENT)?.body).toBe('Edited offline');
    expect(store.confirmed.comment.get(COMMENT)?.body).toBe('Hi');
  });

  it('reads a table of more rows than one slice, each row once', async () => {
    const labels = Array.from({ length: LOAD_SLICE + 3 }, (_, i) =>
      upsert('issue_label', { id: id(`1${i}`), issue_id: ISSUE, label_id: id(`2${i}`), created_at: '' }),
    );
    useFreshIndexedDb();
    const db = await copyOf(upsert('issue', rows.issue(ISSUE, WEB, 1)), ...labels);
    const store = new Store();

    await loadStore(store, db);

    expect(store.rows('issue_label')).toHaveLength(LOAD_SLICE + 3);
    expect(store.groupIds('labelsByIssue', ISSUE)).toHaveLength(LOAD_SLICE + 3);
  }, 60_000);
});
