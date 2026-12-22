// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** How the next load of the board's code goes: a chunk that can't be fetched rejects the `import()`. */
const chunk = vi.hoisted(() => ({ fails: false }));

const FakeBoard = ({ workspace }: { workspace: string }) => (
  <button type="button" data-selection-item tabIndex={0}>
    The board of {workspace}
  </button>
);

const props = { scope: { projectId: 'p' }, workspace: 'acme' };
const failure = "This couldn't be loaded.";
const stillFailing = "This still couldn't be loaded. Check your connection, or reload the page.";

/** A module of its own for each test: the loaded board is remembered for the life of the page. */
async function lazyBoard() {
  vi.resetModules();
  vi.doMock('./issue-board', () => {
    if (chunk.fails) throw new Error('Failed to load chunk');
    return { IssueBoard: FakeBoard };
  });
  const { getAnnouncements } = await import('../lib/announce');
  return { ...(await import('./lazy-issue-board')), said: () => getAnnouncements().map((entry) => entry.text) };
}

/** Stands in for the page's address and a server that answers, to see that nothing reloads the page even then. */
function reloadSpy() {
  const reload = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 200 })),
  );
  vi.stubGlobal('location', { href: 'https://thrustq.test/acme/project/WEB', reload });
  return reload;
}

/** A board that failed to load, with the person on its Try again button. */
async function failedBoard() {
  chunk.fails = true;
  const board = await lazyBoard();
  render(<board.LazyIssueBoard {...props} />);
  await screen.findByText(failure);
  const button = screen.getByRole('button', { name: 'Try again' });
  button.focus();
  return { ...board, button };
}

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
}

const reportError = vi.fn();

beforeEach(() => {
  chunk.fails = false;
  reportError.mockClear();
  vi.stubGlobal('reportError', reportError);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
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

  it('says the failure aloud', async () => {
    setOnline(false);
    const { said } = await failedBoard();
    // Announced from an effect, which may run after the message is already found on screen.
    await vi.waitFor(() => expect(said()).toEqual([failure]));
    // Offline is expected: nothing to report.
    expect(reportError).not.toHaveBeenCalled();
  });

  it('answers each try that fails, and asks for a reload without doing one', async () => {
    const reload = reloadSpy();
    const { button, said } = await failedBoard();
    const user = userEvent.setup();

    await user.click(button);
    expect(button.textContent).toBe('Trying…');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(await screen.findByText(stillFailing)).toBeTruthy();
    expect(button.textContent).toBe('Try again');
    expect(document.activeElement).toBe(button);
    await user.click(button);
    await vi.waitFor(() => expect(said().filter((text) => text === stillFailing)).toHaveLength(2));
    expect(reload).not.toHaveBeenCalled();
    expect(reportError).toHaveBeenCalledOnce();
  });

  // The two ways a reload once took what the person was typing: an answer that came late, after they had moved on.
  it('leaves the page alone when the board arrives while a try is still on its way', async () => {
    const reload = reloadSpy();
    const { button, said } = await failedBoard();
    await userEvent.setup().click(button);
    // The try has failed and still shows that it is trying. Then the board comes by another way: the connection is back.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(button.textContent).toBe('Trying…');
    chunk.fails = false;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(await screen.findByText('The board of acme')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(screen.getByText('The board of acme')).toBeTruthy();
    expect(said()).not.toContain(stillFailing);
    expect(reload).not.toHaveBeenCalled();
  });

  it('keeps what was typed over the board while a try was failing', async () => {
    const reload = reloadSpy();
    chunk.fails = true;
    const { LazyIssueBoard } = await lazyBoard();
    render(
      <>
        <LazyIssueBoard {...props} />
        <div role="dialog" aria-label="Create issue">
          <input aria-label="Title" />
        </div>
      </>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    const title = screen.getByRole<HTMLInputElement>('textbox', { name: 'Title' });
    await user.type(title, 'Half a title');
    expect(await screen.findByText(stillFailing)).toBeTruthy();
    expect(title.value).toBe('Half a title');
    expect(document.activeElement).toBe(title);
    expect(reload).not.toHaveBeenCalled();
  });

  it('draws the board when a try from the button works', async () => {
    const reload = reloadSpy();
    const { button } = await failedBoard();
    chunk.fails = false;
    await userEvent.setup().click(button);
    expect(await screen.findByText('The board of acme')).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it('tries again by itself a moment later, and puts focus that was on Try again on the board', async () => {
    await failedBoard();
    chunk.fails = false;
    const card = await screen.findByText('The board of acme', {}, { timeout: 3000 });
    await vi.waitFor(() => expect(document.activeElement).toBe(card));
  });

  it('keeps a failed load before the switch going, until it works or is stopped', async () => {
    chunk.fails = true;
    const { keepLoadingIssueBoard } = await lazyBoard();
    const loadedNow = vi.fn();
    const failedNow = vi.fn();
    const stop = keepLoadingIssueBoard(loadedNow, failedNow);
    await vi.waitFor(() => expect(failedNow).toHaveBeenCalled());
    chunk.fails = false;
    await vi.waitFor(() => expect(loadedNow).toHaveBeenCalled(), { timeout: 3000 });
    stop();
  });
});
