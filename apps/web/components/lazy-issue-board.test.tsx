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
const stillFailing = "This still couldn't be loaded. Check your connection.";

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

/** The server as the reload asks it. */
function server(answers: boolean) {
  const fetch = vi.fn(async () => {
    if (!answers) throw new TypeError('Failed to fetch');
    return new Response(null, { status: 200 });
  });
  const reload = vi.fn();
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('location', { href: 'https://thrustq.test/acme/project/WEB', reload });
  return { fetch, reload };
}

/** A board that failed to load, with the person on its Reload button. */
async function failedBoard() {
  chunk.fails = true;
  const board = await lazyBoard();
  render(<board.LazyIssueBoard {...props} />);
  await screen.findByText(failure);
  const button = screen.getByRole('button', { name: 'Reload' });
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

  it('says the failure aloud', async () => {
    setOnline(false);
    const { said } = await failedBoard();
    expect(said()).toEqual([failure]);
    // Offline is expected: nothing to report.
    expect(reportError).not.toHaveBeenCalled();
  });

  it('answers each Reload that fails, and keeps the page while the server is out of reach', async () => {
    const { fetch, reload } = server(false);
    const { button, said } = await failedBoard();
    const user = userEvent.setup();

    await user.click(button);
    expect(button.textContent).toBe('Trying…');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(await screen.findByText(stillFailing)).toBeTruthy();
    expect(button.textContent).toBe('Reload');
    expect(document.activeElement).toBe(button);
    await user.click(button);
    await vi.waitFor(() => expect(said().filter((text) => text === stillFailing)).toHaveLength(2));
    expect(fetch).toHaveBeenLastCalledWith(
      'https://thrustq.test/acme/project/WEB',
      expect.objectContaining({ method: 'HEAD', cache: 'no-store' }),
    );
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads the page only when the code still fails and the server answers', async () => {
    const { reload } = server(true);
    const { button } = await failedBoard();
    await userEvent.setup().click(button);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(reportError).toHaveBeenCalledOnce();
  });

  it('asks for the code again before anything, so no page is reloaded when that works', async () => {
    const { fetch, reload } = server(true);
    const { button } = await failedBoard();
    chunk.fails = false;
    await userEvent.setup().click(button);
    expect(await screen.findByText('The board of acme')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('tries again by itself a moment later, and puts focus that was on Reload on the board', async () => {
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
