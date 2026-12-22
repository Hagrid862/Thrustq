// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** How the next load of the board's code goes: a chunk that can't be fetched rejects the `import()`. */
const chunk = vi.hoisted(() => ({ fails: false }));

const FakeBoard = ({ workspace }: { workspace: string }) => <p>The board of {workspace}</p>;

const props = { scope: { projectId: 'p' }, workspace: 'acme' };
const failure = "This couldn't be loaded.";

/** A module of its own for each test: the loaded board is remembered for the life of the page. */
async function lazyBoard() {
  vi.resetModules();
  vi.doMock('./issue-board', () => {
    if (chunk.fails) throw new Error('Failed to load chunk');
    return { IssueBoard: FakeBoard };
  });
  return import('./lazy-issue-board');
}

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
}

beforeEach(() => {
  chunk.fails = false;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the board, loaded on demand (#609)', () => {
  it('holds its place with the skeleton until the code is there', async () => {
    const { LazyIssueBoard } = await lazyBoard();
    const { container } = render(<LazyIssueBoard {...props} />);
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(await screen.findByText('The board of acme')).toBeTruthy();
    expect(container.querySelector('[aria-busy]')).toBeNull();
  });

  it('draws at once when the code was loaded before, so a way back finds the board', async () => {
    const { LazyIssueBoard, loadIssueBoard } = await lazyBoard();
    await loadIssueBoard();
    render(<LazyIssueBoard {...props} />);
    expect(screen.getByText('The board of acme')).toBeTruthy();
  });

  it('says so when the code can’t be fetched offline, and tries again from the button', async () => {
    setOnline(false);
    chunk.fails = true;
    const { LazyIssueBoard } = await lazyBoard();
    render(<LazyIssueBoard {...props} />);
    expect(await screen.findByText(failure)).toBeTruthy();

    chunk.fails = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reload' }));
    expect(await screen.findByText('The board of acme')).toBeTruthy();
  });

  it('loads by itself when the connection is back', async () => {
    setOnline(false);
    chunk.fails = true;
    const { LazyIssueBoard } = await lazyBoard();
    render(<LazyIssueBoard {...props} />);
    await screen.findByText(failure);

    chunk.fails = false;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(await screen.findByText('The board of acme')).toBeTruthy();
  });
});
