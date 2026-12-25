// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { IssueStatus, SyncRow } from '@thrustq/shared';
import type { ComponentProps } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { issueRows } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { setViewportWidth } from '../lib/testing/viewport';
import { fakeEngine } from './issue-picker-testing';
import { loadIssueBoard } from './lazy-issue-board';
import { ProjectBoard } from './project-board';
import { statusNames } from './status-icon';

/**
 * jsdom has no layout, so a real pointer drag cannot find a drop target. These tests stand in for the library's part
 * (what the card is over, where the drag ended) and check what the board does with it: the wiring of a drop to
 * `issue.set_status`, the drop target, the insertion line and the card kept drawn. The drag itself was tried in Chromium.
 */
const drag = vi.hoisted(() => ({
  provider: null as null | { onDragEnd?: (event: never) => void },
  source: null as null | { id: string; data: unknown },
  over: null as string | null,
}));

// The command menu can leave the page (deleting and duplicating an issue), so it asks for the router.
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@dnd-kit/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/react')>();
  return {
    ...actual,
    DragDropProvider: (props: ComponentProps<typeof actual.DragDropProvider>) => {
      drag.provider = props as unknown as typeof drag.provider;
      return <actual.DragDropProvider {...props} />;
    },
    useDragOperation: () => ({ source: drag.source, target: undefined }),
    useDroppable: (input: Parameters<typeof actual.useDroppable>[0]) => ({
      ...actual.useDroppable(input),
      isDropTarget: drag.over === input.id,
    }),
  };
});
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));

const issueId = (n: number) => id(`1${n.toString(16).padStart(5, '0')}`);
const issue = (n: number, status: IssueStatus, overrides: Partial<SyncRow<'issue'>> = {}): SyncRow<'issue'> => ({
  ...rows.issue(issueId(n), WEB, n),
  title: `Task ${n}`,
  status,
  ...overrides,
});

function renderBoard(issues: SyncRow<'issue'>[]) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, issue: issues, issue_label: [] });
    tx.setStatus('ready');
  });
  const fake = fakeEngine();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: id('a1'), workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>
          <ProjectBoard projectId={WEB} workspace="acme" />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return fake;
}

const columnData = (status: IssueStatus) => ({ grouping: 'status', value: status, name: statusNames[status] });
const cardOf = (n: number, status: IssueStatus = 'todo') => ({
  id: issueId(n),
  data: { issueId: issueId(n), key: `WEB-${n}`, ...columnData(status) },
});
const dropEnd = (source: unknown, target: unknown, canceled = false) =>
  drag.provider?.onDragEnd?.({ canceled, operation: { source, target } } as never);
const column = (name: string) => screen.getByRole('group', { name });

// The board is loaded on demand; these tests are about the board once it is there (lazy-issue-board.test.tsx).
beforeAll(() => loadIssueBoard());

beforeEach(() => {
  setViewportWidth(1440);
  drag.provider = null;
  drag.source = null;
  drag.over = null;
});
afterEach(() => cleanup());

describe('dropping a card', () => {
  it('sets the status of the column it was dropped on, and nothing else', () => {
    const fake = renderBoard([issue(1, 'todo')]);
    dropEnd(cardOf(1), { data: columnData('in_review') });
    expect(fake.mutate).toHaveBeenCalledTimes(1);
    expect(fake.mutate).toHaveBeenCalledWith('issue.set_status', { issue_id: issueId(1), status: 'in_review' });
  });

  it('sends nothing for a canceled drag, a drop outside the columns or back on the same status', () => {
    const fake = renderBoard([issue(1, 'todo')]);
    dropEnd(cardOf(1), { data: columnData('in_review') }, true);
    dropEnd(cardOf(1), null);
    dropEnd(cardOf(1), { data: columnData('todo') });
    expect(fake.mutate).not.toHaveBeenCalled();
  });
});

describe('the drop target', () => {
  it('tints the column the card is over and draws the line where it lands by priority, then newest', () => {
    drag.source = cardOf(1);
    drag.over = 'status:in_review';
    // The medium issue goes between the urgent one and the one without priority.
    renderBoard([
      issue(1, 'todo', { priority: 'medium' }),
      issue(2, 'in_review', { priority: 'urgent' }),
      issue(3, 'in_review', { priority: 'none' }),
    ]);
    expect(column('In Review 2 issues').getAttribute('data-drop-target')).toBe('true');
    const line = column('In Review 2 issues').querySelector('[data-insertion-line]') as HTMLElement;
    // One estimated slot of 116 px before it: the line is in the middle of the 12 px gap above the second card.
    expect(line.style.top).toBe('109px');
    expect(column('Todo 1 issue').getAttribute('data-drop-target')).toBeNull();
  });

  it('shows no target over the card’s own status', () => {
    drag.source = cardOf(1);
    drag.over = 'status:todo';
    renderBoard([issue(1, 'todo')]);
    expect(column('Todo 1 issue').getAttribute('data-drop-target')).toBeNull();
    expect(document.querySelector('[data-insertion-line]')).toBeNull();
  });
});

describe('a long column during a drag', () => {
  const many = Array.from({ length: 400 }, (_, index) => issue(index + 1, 'todo'));
  const slots = () => within(column('Todo 400 issues')).getAllByRole('listitem');
  const isDrawn = (title: string) => slots().some((slot) => slot.textContent?.includes(title));

  it('keeps the dragged card drawn when it is far from the window, without drawing what lies between', () => {
    drag.source = cardOf(1);
    renderBoard(many);
    // Display order puts the newest first when priorities are equal, so Task 1 (oldest) is last: far from the window.
    expect(isDrawn('Task 1')).toBe(true);
    expect(slots().length).toBeLessThan(30);
  });

  it('draws just the window when nothing is dragged', () => {
    renderBoard(many);
    expect(isDrawn('Task 1')).toBe(false);
    expect(slots().length).toBeLessThan(30);
  });
});
