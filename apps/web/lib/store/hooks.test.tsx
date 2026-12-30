// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { memo, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANA, BEN, id, rows, WEB } from '../local-db/testing';
import {
  StoreProvider,
  useIssue,
  useIssueByKey,
  useIssueGroups,
  useMentionNames,
  useNewAssignmentCount,
  useStoreStatus,
} from './hooks';
import { Store } from './store';

const issueId = (n: number) => id(`d${n}`);

function storeWith(count: number): Store {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      project: [rows.project(WEB, 'WEB')],
      issue: Array.from({ length: count }, (_, i) => rows.issue(issueId(i + 1), WEB, i + 1)),
    });
    tx.setStatus('ready');
  });
  return store;
}

/** Renders per component (or row ID) in the test below. */
const renders = new Map<string, number>();
const count = (name: string) => renders.set(name, (renders.get(name) ?? 0) + 1);

const Row = memo(function Row({ id }: { id: string }) {
  const issue = useIssue(id);
  count(id);
  return <li>{issue?.title}</li>;
});

function List() {
  const groups = useIssueGroups({ projectId: WEB });
  count('list');
  return <ul>{groups.flatMap((group) => group.issueIds.map((rowId) => <Row key={rowId} id={rowId} />))}</ul>;
}

function Badge() {
  const newCount = useNewAssignmentCount(ANA);
  count('badge');
  return <span>{newCount}</span>;
}

function wrapper(store: Store) {
  return ({ children }: { children: ReactNode }) => <StoreProvider store={store}>{children}</StoreProvider>;
}

describe('store hooks', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('re-renders only the components whose data changed', () => {
    const store = storeWith(3);
    renders.clear();

    render(
      <StoreProvider store={store}>
        <List />
        <Badge />
      </StoreProvider>,
    );
    const initial = new Map(renders);
    expect(initial).toEqual(
      new Map([
        [issueId(1), 1],
        [issueId(2), 1],
        [issueId(3), 1],
        ['list', 1],
        ['badge', 1],
      ]),
    );

    // A title: only that row.
    act(() => {
      store.batch((tx) => tx.putConfirmed('issue', { ...rows.issue(issueId(2), WEB, 2), title: 'Renamed' }));
    });
    expect(screen.getByText('Renamed')).toBeTruthy();
    expect(renders.get(issueId(2))).toBe(2);
    expect([renders.get(issueId(1)), renders.get(issueId(3)), renders.get('list'), renders.get('badge')]).toEqual([
      1, 1, 1, 1,
    ]);

    // A status: the row and the list (another group), nothing else.
    act(() => {
      store.batch((tx) => tx.putConfirmed('issue', { ...rows.issue(issueId(3), WEB, 3), status: 'in_progress' }));
    });
    expect([renders.get(issueId(3)), renders.get('list'), renders.get(issueId(1)), renders.get('badge')]).toEqual([
      2, 2, 1, 1,
    ]);

    // A marker for Ana: the badge only.
    act(() => {
      store.batch((tx) => tx.putConfirmed('assignment_marker', rows.marker(id('e1'), issueId(1))));
    });
    expect([renders.get('badge'), renders.get('list'), renders.get(issueId(1))]).toEqual([2, 2, 1]);
  });

  it('renders an optimistic change and its rollback', () => {
    const store = storeWith(1);
    const { result } = renderHook(() => useIssueByKey('WEB-1'), { wrapper: wrapper(store) });
    expect(result.current?.issue.status).toBe('todo');
    act(() => {
      store.batch((tx) =>
        tx.addLayers([
          {
            id: 'm1',
            apply: (view) => {
              const issue = view.get('issue', issueId(1));
              if (issue) view.put('issue', { ...issue, status: 'done' });
            },
          },
        ]),
      );
    });
    expect(result.current?.issue.status).toBe('done');
    act(() => {
      store.batch((tx) => tx.removeLayers(['m1']));
    });
    expect(result.current?.issue.status).toBe('todo');
  });

  it('reports loading until the first load', () => {
    const store = new Store();
    const { result } = renderHook(() => useStoreStatus(), { wrapper: wrapper(store) });
    expect(result.current).toBe('loading');
    act(() => {
      store.batch((tx) => tx.setStatus('ready'));
    });
    expect(result.current).toBe('ready');
  });

  it('needs a provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useStoreStatus())).toThrow('StoreProvider');
  });

  describe('useMentionNames', () => {
    const mention = (userId: string) => `[@Typed](mention:${userId})`;

    it('gives the current name of each mentioned person the copy knows, and follows a rename', () => {
      const store = new Store();
      store.batch((tx) => {
        tx.replaceConfirmed({ user: [rows.user(ANA, 'Ana'), rows.user(BEN, null, 'ben@example.com')] });
        tx.setStatus('ready');
      });
      const text = `${mention(ANA)} ${mention(BEN)} ${mention(id('ff'))}`;
      const { result } = renderHook(() => useMentionNames(text), { wrapper: wrapper(store) });
      // A person with no name is their email; one the copy doesn't know is left out.
      expect(result.current).toEqual({ [ANA]: 'Ana', [BEN]: 'ben@example.com' });

      const before = result.current;
      act(() => {
        store.batch((tx) =>
          tx.replaceConfirmed({ user: [rows.user(ANA, 'Ana Smith'), rows.user(BEN, null, 'ben@example.com')] }),
        );
      });
      expect(result.current).toEqual({ [ANA]: 'Ana Smith', [BEN]: 'ben@example.com' });
      expect(result.current).not.toBe(before);
    });

    it('names whoever a link can point to, however the text around it is written', () => {
      const store = new Store();
      store.batch((tx) => {
        tx.replaceConfirmed({ user: [rows.user(ANA, 'Ana'), rows.user(BEN, 'Ben')] });
        tx.setStatus('ready');
      });
      // Neither way of writing the link is one `parseMentions` reads.
      const text = `[x][1]\n\n[1]: mention:${ANA.toUpperCase()}\n\n# a \`\n${mention(BEN)} \``;
      const { result } = renderHook(() => useMentionNames(text), { wrapper: wrapper(store) });
      expect(result.current).toEqual({ [ANA]: 'Ana', [BEN]: 'Ben' });
    });

    it('is empty for a text with no mention, and without a provider (no one is known)', () => {
      const store = new Store();
      const plain = renderHook(() => useMentionNames('no mention'), { wrapper: wrapper(store) });
      expect(plain.result.current).toEqual({});
      const bare = renderHook(() => useMentionNames(mention(ANA)));
      expect(bare.result.current).toEqual({});
    });
  });
});
