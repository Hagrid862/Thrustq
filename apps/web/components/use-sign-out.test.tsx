// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SyncEngineProvider } from '../lib/sync/provider';
import { useSignOut } from './use-sign-out';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
const { toast } = await import('../lib/toast');

type Options = Parameters<typeof useSignOut>[0];

/** The menu item that calls `start`, with the dialog beside it. */
function SignOutButton(options: Options) {
  const { start, dialog } = useSignOut(options);
  return (
    <>
      <button type="button" onClick={() => void start()}>
        Sign out
      </button>
      {dialog}
    </>
  );
}

function setup({ unsent = 0, drafts = 0, perform = vi.fn(async () => {}) } = {}) {
  const prepare = vi.fn(async () => unsent);
  const countDrafts = vi.fn(async () => drafts);
  const user = userEvent.setup();
  render(<SignOutButton prepare={prepare} countDrafts={countDrafts} perform={perform} />);
  return { user, prepare, perform };
}

const dialog = () => screen.queryByRole('alertdialog');

describe('useSignOut', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('signs out at once, with no dialog, when nothing would be lost', async () => {
    const { user, perform } = setup({ unsent: 0 });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(perform).toHaveBeenCalledOnce());
    expect(dialog()).toBeNull();
  });

  it('warns first when changes are unsent, and says how many', async () => {
    const { user, perform } = setup({ unsent: 3 });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    const warning = await screen.findByRole('alertdialog', { name: 'Sign out and lose unsent changes?' });
    expect(warning.textContent).toContain('3 changes have not reached the server yet');
    expect(warning.textContent).toContain('deletes them together with the local copies on this browser');
    expect(perform).not.toHaveBeenCalled();
  });

  it('names the other workspaces that hold some of them (#716)', async () => {
    const prepare = vi.fn(async () => 2);
    const elsewhere = vi.fn(async () => ['Globex']);
    const user = userEvent.setup();
    render(<SignOutButton prepare={prepare} countDrafts={async () => 0} elsewhere={elsewhere} />);
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect((await screen.findByRole('alertdialog')).textContent).toContain(
      'not reached the server yet. Some of it is in Globex: to keep it, open that workspace while online before signing out. Signing out',
    );
  });

  it('says "1 change has" for one', async () => {
    const { user } = setup({ unsent: 1 });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect((await screen.findByRole('alertdialog')).textContent).toContain('1 change has not reached');
  });

  it.each([
    { unsent: 1, drafts: 1, says: '1 description draft has not been saved. Signing out' },
    { unsent: 2, drafts: 2, says: '2 description drafts have not been saved. Signing out' },
    {
      unsent: 3,
      drafts: 1,
      says: '2 changes have not reached the server yet, and 1 description draft has not been saved. Signing out',
    },
  ])('names the description drafts apart: $drafts of $unsent unsent', async ({ unsent, drafts, says }) => {
    const { user } = setup({ unsent, drafts });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect((await screen.findByRole('alertdialog')).textContent).toContain(says);
  });

  it('keeps everything when the warning is cancelled', async () => {
    const { user, perform } = setup({ unsent: 2 });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(perform).not.toHaveBeenCalled();
  });

  it('signs out once the warning is confirmed', async () => {
    const { user, perform } = setup({ unsent: 2 });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await user.click(await screen.findByRole('button', { name: 'Sign out and discard' }));
    await waitFor(() => expect(perform).toHaveBeenCalledOnce());
  });

  it('sends the running engine to the sign-out, and tells the person when it fails', async () => {
    const engine = { push: vi.fn(), close: vi.fn() };
    const perform = vi.fn(async () => {
      throw new Error('blocked');
    });
    const prepare = vi.fn(async () => 0);
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const user = userEvent.setup();
    // The engine is a fake with the two methods sign-out uses.
    render(
      <SyncEngineProvider value={engine as never}>
        <SignOutButton prepare={prepare} perform={perform} />
      </SyncEngineProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining('Couldn’t sign out')));
    expect(prepare).toHaveBeenCalledWith(engine);
    expect(perform).toHaveBeenCalledWith(engine);
    vi.unstubAllGlobals();
  });

  it('tells the person when the unsent changes cannot be counted, and deletes nothing', async () => {
    vi.stubGlobal('reportError', vi.fn());
    const perform = vi.fn(async () => {});
    const prepare = vi.fn(async () => {
      throw new Error('IndexedDB unavailable');
    });
    const user = userEvent.setup();
    render(<SignOutButton prepare={prepare} perform={perform} />);
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining('Couldn’t sign out')));
    expect(perform).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
