import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it, vi } from 'vitest';
import { ANA, BEN, id, rows, SEC, WEB } from '../local-db/testing';
import { indexTopic, rowTopic } from './indexes';
import { Store } from './store';
import type { OptimisticLayer } from './view';

const ISSUE = id('d1');
const OTHER = id('d2');

function loaded(issues: SyncRow<'issue'>[] = [rows.issue(ISSUE, WEB, 1), rows.issue(OTHER, WEB, 2)]): Store {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ project: [rows.project(WEB, 'WEB'), rows.project(SEC, 'SEC')], issue: issues });
    tx.setStatus('ready');
  });
  return store;
}

/** A layer that sets an issue's field, like the shared `issue.set_*` mutators. */
function setField<K extends keyof SyncRow<'issue'>>(
  mutationId: string,
  issueId: string,
  field: K,
  value: SyncRow<'issue'>[K],
): OptimisticLayer {
  return {
    id: mutationId,
    apply: (view) => {
      const issue = view.get('issue', issueId);
      if (issue) view.put('issue', { ...issue, [field]: value });
    },
  };
}

/** Counts notifications for some topics. */
function listen(store: Store, topics: string[]) {
  const notify = vi.fn();
  for (const topic of topics) store.version(topic);
  store.watch({ notify }, topics);
  return notify;
}

describe('Store', () => {
  it('starts loading and empty, and is ready after the first load', () => {
    expect(new Store().status).toBe('loading');
    const store = loaded();
    expect(store.status).toBe('ready');
    expect(store.row('issue', ISSUE)?.number).toBe(1);
    expect(store.rows('issue')).toHaveLength(2);
  });

  it('keeps group indexes per project and status, sorted by priority then newest', () => {
    const older = {
      ...rows.issue(id('d3'), WEB, 3),
      priority: 'high' as const,
      created_at: '2026-12-01T00:00:00.000Z',
    };
    const newer = {
      ...rows.issue(id('d4'), WEB, 4),
      priority: 'high' as const,
      created_at: '2026-12-02T00:00:00.000Z',
    };
    const urgent = { ...rows.issue(id('d5'), WEB, 5), priority: 'urgent' as const };
    const store = loaded([rows.issue(ISSUE, WEB, 1), older, newer, urgent]);
    expect(store.groupIds('issuesByProjectStatus', `${WEB}:todo`)).toEqual([id('d5'), id('d4'), id('d3'), ISSUE]);
    expect(store.groupIds('issuesByProjectStatus', `${SEC}:todo`)).toEqual([]);
  });

  it('returns the same group array until the group changes', () => {
    const store = loaded();
    const before = store.groupIds('issuesByProjectStatus', `${WEB}:todo`);
    store.batch((tx) => tx.putConfirmed('issue', { ...rows.issue(ISSUE, WEB, 1), title: 'Renamed' }));
    expect(store.groupIds('issuesByProjectStatus', `${WEB}:todo`)).toBe(before);
    store.batch((tx) => tx.putConfirmed('issue', { ...rows.issue(ISSUE, WEB, 1), status: 'done' }));
    expect(store.groupIds('issuesByProjectStatus', `${WEB}:todo`)).toEqual([OTHER]);
    expect(store.groupIds('issuesByProjectStatus', `${WEB}:done`)).toEqual([ISSUE]);
  });

  it('notifies only the topics a batch changed, once per batch', () => {
    const store = loaded();
    const issue = listen(store, [rowTopic('issue', ISSUE)]);
    const other = listen(store, [rowTopic('issue', OTHER)]);
    const todo = listen(store, [indexTopic('issuesByProjectStatus', `${WEB}:todo`)]);
    store.batch((tx) => {
      tx.putConfirmed('issue', { ...rows.issue(ISSUE, WEB, 1), title: 'A' });
      tx.putConfirmed('issue', { ...rows.issue(ISSUE, WEB, 1), title: 'B' });
    });
    expect([issue.mock.calls.length, other.mock.calls.length, todo.mock.calls.length]).toEqual([1, 0, 0]);
    store.batch((tx) => tx.putConfirmed('issue', { ...rows.issue(ISSUE, WEB, 1), title: 'B', priority: 'low' }));
    expect([issue.mock.calls.length, todo.mock.calls.length]).toEqual([2, 1]);
  });

  it('does not notify for a row written again with the same values', () => {
    const store = loaded();
    const issue = listen(store, [rowTopic('issue', ISSUE)]);
    const before = store.row('issue', ISSUE);
    store.batch((tx) => tx.putConfirmed('issue', rows.issue(ISSUE, WEB, 1)));
    expect(issue).not.toHaveBeenCalled();
    expect(store.row('issue', ISSUE)).toBe(before);
  });

  it('finds issues by current and old number through unique indexes', () => {
    const store = loaded();
    store.batch((tx) => tx.putConfirmed('issue_alias', rows.alias(id('e1'), ISSUE, SEC, 7)));
    expect(store.unique('projectByPrefix', 'SEC')).toBe(SEC);
    expect(store.unique('issueByNumber', `${WEB}:2`)).toBe(OTHER);
    expect(store.unique('aliasByNumber', `${SEC}:7`)).toBe(id('e1'));
  });

  it('gives a unique key back to the row that still claims it when the later claimant leaves', () => {
    const store = loaded([rows.issue(ISSUE, SEC, 5), rows.issue(OTHER, WEB, 5)]);
    const key = `${SEC}:5`;
    const claim = () => store.batch((tx) => tx.addLayers([setField('m1', OTHER, 'project_id', SEC)]));
    claim();
    expect(store.unique('issueByNumber', key)).toBe(OTHER);
    const listener = listen(store, [indexTopic('issueByNumber', key)]);
    store.batch((tx) => tx.removeLayers(['m1']));
    expect(store.unique('issueByNumber', key)).toBe(ISSUE);
    expect(listener).toHaveBeenCalledTimes(1);

    // The shadowed row leaving doesn't take the key from the holder, and nothing is left behind.
    claim();
    store.batch((tx) => tx.deleteConfirmed('issue', ISSUE));
    expect(store.unique('issueByNumber', key)).toBe(OTHER);
    store.batch((tx) => tx.removeLayers(['m1']));
    expect(store.unique('issueByNumber', key)).toBeUndefined();
  });

  describe('optimistic layers', () => {
    it('shows a layer on top of the confirmed copy without changing it', () => {
      const store = loaded();
      const result = store.batch((tx) => tx.addLayers([setField('m1', ISSUE, 'status', 'done')]));
      expect(result.failedLayers).toEqual([]);
      expect(store.row('issue', ISSUE)?.status).toBe('done');
      expect(store.confirmed.issue.get(ISSUE)?.status).toBe('todo');
      expect(store.groupIds('issuesByProjectStatus', `${WEB}:done`)).toEqual([ISSUE]);
      expect(store.layerIds).toEqual(['m1']);
    });

    it('replays layers in order, each on the result of the ones before', () => {
      const store = loaded();
      store.batch((tx) =>
        tx.addLayers([setField('m1', ISSUE, 'title', 'First'), setField('m2', ISSUE, 'priority', 'urgent')]),
      );
      store.batch((tx) => tx.addLayers([setField('m3', ISSUE, 'title', 'Third')]));
      expect(store.row('issue', ISSUE)).toMatchObject({ title: 'Third', priority: 'urgent' });
    });

    it('rebases after a confirmed change: the pull plus the layers still queued', () => {
      const store = loaded();
      store.batch((tx) => tx.addLayers([setField('m1', ISSUE, 'title', 'Mine')]));
      // Someone else changed the priority; my title is still queued.
      store.batch((tx) => tx.putConfirmed('issue', { ...rows.issue(ISSUE, WEB, 1), priority: 'high' }));
      expect(store.row('issue', ISSUE)).toMatchObject({ title: 'Mine', priority: 'high' });
    });

    it('applies a pull and the removal of the layers it covers as one change', () => {
      const store = loaded();
      store.batch((tx) => tx.addLayers([setField('m1', ISSUE, 'title', 'Mine')]));
      const issue = listen(store, [rowTopic('issue', ISSUE)]);
      store.batch((tx) => {
        tx.putConfirmed('issue', { ...rows.issue(ISSUE, WEB, 1), title: 'Mine' });
        tx.removeLayers(['m1']);
      });
      // Same values before and after: no flicker, no notification.
      expect(issue).not.toHaveBeenCalled();
      expect(store.layerIds).toEqual([]);
      expect(store.row('issue', ISSUE)?.title).toBe('Mine');
    });

    it('rolls back a removed layer', () => {
      const store = loaded();
      store.batch((tx) =>
        tx.addLayers([setField('m1', ISSUE, 'status', 'done'), setField('m2', OTHER, 'title', 'Kept')]),
      );
      store.batch((tx) => tx.removeLayers(['m1']));
      expect(store.row('issue', ISSUE)?.status).toBe('todo');
      expect(store.row('issue', OTHER)?.title).toBe('Kept');
      expect(store.groupIds('issuesByProjectStatus', `${WEB}:done`)).toEqual([]);
    });

    it('creates and deletes rows', () => {
      const store = loaded();
      const created = rows.issue(id('d9'), WEB, 3);
      store.batch((tx) =>
        tx.addLayers([
          { id: 'm1', apply: (view) => view.put('issue', created) },
          { id: 'm2', apply: (view) => view.delete('issue', OTHER) },
        ]),
      );
      expect(store.row('issue', id('d9'))).toBe(created);
      expect(store.row('issue', OTHER)).toBeUndefined();
      expect(store.groupIds('issuesByProjectStatus', `${WEB}:todo`)).toEqual([id('d9'), ISSUE]);
    });

    it('lets a layer read the rows of the layers before it', () => {
      const store = loaded();
      const seen: string[] = [];
      store.batch((tx) =>
        tx.addLayers([
          { id: 'm1', apply: (view) => view.delete('issue', ISSUE) },
          { id: 'm2', apply: (view) => view.put('issue', rows.issue(id('d9'), WEB, 3)) },
          { id: 'm3', apply: (view) => seen.push(...[...view.rows('issue')].map((issue) => issue.id)) },
        ]),
      );
      expect(seen.sort()).toEqual([OTHER, id('d9')].sort());
    });

    it('keeps a throwing layer from writing anything, reports it and retries it on the next rebase', () => {
      const store = loaded();
      let attempts = 0;
      const failing: OptimisticLayer = {
        id: 'm1',
        apply: (view) => {
          attempts++;
          const issue = view.get('issue', id('d9'));
          view.put('issue', { ...rows.issue(ISSUE, WEB, 1), title: 'Half done' });
          if (!issue) throw new Error('No such issue');
          view.put('issue', { ...issue, title: 'Done' });
        },
      };
      expect(store.batch((tx) => tx.addLayers([failing])).failedLayers).toEqual(['m1']);
      expect(store.row('issue', ISSUE)?.title).toBe('Issue 1');
      const result = store.batch((tx) => tx.putConfirmed('issue', rows.issue(id('d9'), WEB, 3)));
      expect(result.failedLayers).toEqual([]);
      expect(attempts).toBe(2);
      expect(store.row('issue', id('d9'))?.title).toBe('Done');
    });

    it('adds a mutation once, however often it is added', () => {
      const store = loaded();
      const bump: OptimisticLayer = {
        id: 'm1',
        apply: (view) => {
          const issue = view.get('issue', ISSUE);
          if (issue) view.put('issue', { ...issue, number: issue.number + 1 });
        },
      };
      store.batch((tx) => tx.addLayers([bump, bump]));
      store.batch((tx) => tx.addLayers([bump]));
      expect(store.layerIds).toEqual(['m1']);
      expect(store.row('issue', ISSUE)?.number).toBe(2);
    });

    it('replaces the whole queue', () => {
      const store = loaded();
      store.batch((tx) => tx.addLayers([setField('m1', ISSUE, 'title', 'Old')]));
      store.batch((tx) => tx.replaceLayers([setField('m2', OTHER, 'title', 'New')]));
      expect(store.layerIds).toEqual(['m2']);
      expect(store.row('issue', ISSUE)?.title).toBe('Issue 1');
      expect(store.row('issue', OTHER)?.title).toBe('New');
    });
  });

  it('indexes issues by assignee and leaves unassigned ones out', () => {
    const store = loaded([{ ...rows.issue(ISSUE, WEB, 1), assignee_id: ANA }, rows.issue(OTHER, WEB, 2)]);
    expect(store.groupIds('issuesByAssigneeStatus', `${ANA}:todo`)).toEqual([ISSUE]);
    store.batch((tx) => tx.addLayers([setField('m1', ISSUE, 'assignee_id', BEN)]));
    expect(store.groupIds('issuesByAssigneeStatus', `${ANA}:todo`)).toEqual([]);
    expect(store.groupIds('issuesByAssigneeStatus', `${BEN}:todo`)).toEqual([ISSUE]);
  });

  it('publishes what a throwing batch wrote, then rethrows', () => {
    const store = loaded();
    expect(() =>
      store.batch((tx) => {
        tx.deleteConfirmed('issue', ISSUE);
        throw new Error('Boom');
      }),
    ).toThrow('Boom');
    expect(store.row('issue', ISSUE)).toBeUndefined();
    expect(store.groupIds('issuesByProjectStatus', `${WEB}:todo`)).toEqual([OTHER]);
  });

  it('puts the failed layers on the error of a throwing batch', () => {
    const store = loaded();
    const failing: OptimisticLayer = {
      id: 'm1',
      apply: () => {
        throw new Error('No such issue');
      },
    };
    const boom = new Error('Boom');
    expect(() =>
      store.batch((tx) => {
        tx.addLayers([failing]);
        throw boom;
      }),
    ).toThrow(boom);
    expect(boom).toMatchObject({ failedLayers: ['m1'] });
  });

  it('refuses nested batches', () => {
    const store = loaded();
    expect(() => store.batch(() => store.batch(() => {}))).toThrow('nest');
  });

  it('resets to an empty copy and keeps the layers that still apply', () => {
    const store = loaded();
    store.batch((tx) => tx.addLayers([{ id: 'm1', apply: (view) => view.put('issue', rows.issue(id('d9'), SEC, 1)) }]));
    store.batch((tx) => tx.replaceConfirmed({}));
    expect(store.rows('issue').map((issue) => issue.id)).toEqual([id('d9')]);
    expect(store.unique('projectByPrefix', 'WEB')).toBeUndefined();
  });
});
