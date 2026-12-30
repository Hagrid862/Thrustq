// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApiToken } from '@thrustq/shared';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { ApiRequestError } from '../lib/api/error';
import { StoreProvider } from '../lib/store/hooks';
import { sidebarStore } from '../lib/store/sidebar-fixture';
import { isChecked } from '../lib/testing/checked';
import { setViewportWidth } from '../lib/testing/viewport';
import { toast } from '../lib/toast';
import { ApiTokensPage } from './api-tokens-page';

const InStore = ({ children }: { children: ReactNode }) => (
  <StoreProvider store={sidebarStore()}>{children}</StoreProvider>
);

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/settings/tokens',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const apiMock = vi.mocked(api) as unknown as ReturnType<typeof vi.fn>;
const SECRET = `tq_pat_${'A'.repeat(43)}`;
const DAY = 86_400_000;

const token = (overrides: Partial<ApiToken>): ApiToken => ({
  id: '0193f300-0000-7000-8000-000000000001',
  name: 'Claude on my laptop',
  scope: 'read',
  workspace: { id: '0193f300-0000-7000-8000-000000000009', name: 'Acme', slug: 'acme' },
  expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
  lastUsedAt: null,
  createdAt: new Date(Date.now() - DAY).toISOString(),
  ...overrides,
});

type Options = { body?: Record<string, unknown>; path?: { tokenId: string }; headers?: Record<string, string> };

/** The server's side: the tokens it holds, and what each call does. */
function server(initial: ApiToken[] = []) {
  let tokens = [...initial];
  apiMock.mockImplementation(async (method: string, path: string, options?: Options) => {
    if (method === 'get' && path === '/api/tokens') return { tokens };
    if (method === 'post' && path === '/api/tokens') {
      const made = token({
        id: `0193f300-0000-7000-8000-00000000010${tokens.length}`,
        name: String(options?.body?.name),
        scope: options?.body?.scope as ApiToken['scope'],
      });
      tokens = [made, ...tokens];
      return { token: made, secret: SECRET };
    }
    if (method === 'delete') {
      const gone = tokens.find((entry) => entry.id === options?.path?.tokenId);
      tokens = tokens.filter((entry) => entry !== gone);
      return gone;
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
}

function setup(initial: ApiToken[] = [], writeText = vi.fn(async (_text: string) => undefined)) {
  server(initial);
  const user = userEvent.setup();
  // After `userEvent.setup()`, which installs a clipboard of its own.
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const view = render(<ApiTokensPage />, { wrapper: InStore });
  return { user, writeText, view };
}

/** The first load is over, whether or not there are tokens. */
const loaded = () => waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
const table = () => screen.findByRole('table', { name: 'Your tokens' });
const headerCreate = () => within(screen.getByRole('banner')).getByRole('button', { name: 'Create token' });
const dialog = () => screen.findByRole('dialog');
const posts = () => apiMock.mock.calls.filter(([method]) => method === 'post');

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await loaded();
  await user.click(headerCreate());
  return await dialog();
}

/** Makes a token named `name` through the dialog and waits for the secret. */
async function create(user: ReturnType<typeof userEvent.setup>, name: string) {
  const box = await openDialog(user);
  await user.type(within(box).getByRole('textbox', { name: 'Name' }), name);
  await user.click(within(box).getByRole('button', { name: 'Create token' }));
  await within(box).findByRole('textbox', { name: 'Token' });
  return box;
}

describe('ApiTokensPage', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('has the page title and the line that a token acts as you in one workspace', async () => {
    setup();
    expect(screen.getByRole('heading', { level: 1, name: 'API tokens' })).toBeDefined();
    expect(
      screen.getByText('A token acts as you, in the workspace you make it in. Treat tokens like passwords.'),
    ).toBeDefined();
    await loaded();
  });

  describe('the empty state', () => {
    it('says there are no tokens, offers Create token and a link to the guide', async () => {
      const { user } = setup();
      expect(
        await screen.findByText(/No API tokens yet\. Create one to let a script or an AI agent use Thrustq as you\./),
      ).toBeDefined();
      const guide = screen.getByRole('link', { name: 'How tokens work' });
      expect(guide.getAttribute('href')).toContain('docs/guides/api-tokens.md');
      expect(guide.getAttribute('rel')).toContain('noopener');
      const inList = screen
        .getAllByRole('button', { name: 'Create token' })
        .find((button) => !screen.getByRole('banner').contains(button));
      await user.click(inList as HTMLElement);
      expect(await dialog()).toBeDefined();
    });
  });

  describe('the list', () => {
    it('shows name, access, created, last used and expiry, and an expired token as Expired', async () => {
      setup([
        token({
          id: '0193f300-0000-7000-8000-000000000002',
          name: 'Deploy script',
          scope: 'read_write',
          lastUsedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
        }),
        token({ name: 'Old', expiresAt: new Date(Date.now() - DAY).toISOString() }),
      ]);
      const rows = within(await table())
        .getAllByRole('row')
        .slice(1);
      expect(
        within(screen.getByRole('table'))
          .getAllByRole('columnheader')
          .map((cell) => cell.textContent),
      ).toEqual(['Name', 'Workspace', 'Access', 'Created', 'Last used', 'Expires', 'Actions']);
      expect(rows[0]?.textContent).toContain('Deploy script');
      expect(rows[0]?.textContent).toContain('Read and write');
      expect(rows[0]?.textContent).toContain('3 hours ago');
      expect(rows[1]?.textContent).toContain('Old');
      expect(rows[1]?.textContent).toContain('Read only');
      expect(rows[1]?.textContent).toContain('Never');
      expect(rows[1]?.textContent).toContain('Expired');
    });

    it('puts the facts under the name on a phone, so Revoke is in sight without scrolling (#589)', async () => {
      setViewportWidth(390);
      setup([token({ name: 'CI' })]);
      const row = (await screen.findByRole('button', { name: 'Revoke CI' })).closest('tr') as HTMLElement;
      expect(
        within(screen.getByRole('table'))
          .getAllByRole('columnheader')
          .map((cell) => cell.textContent),
      ).toEqual(['Name', 'Actions']);
      expect(within(row).getByRole('rowheader').textContent).toContain('Read only');
      expect(within(row).getByRole('rowheader').textContent).toContain('Last used Never');
      expect(within(row).getAllByRole('cell')).toHaveLength(1);
    });

    it('shows no secret anywhere in it', async () => {
      setup([token({})]);
      await table();
      expect(document.body.textContent).not.toContain('tq_pat_');
    });

    it('offers Try again when the list does not load', async () => {
      const user = userEvent.setup();
      server([token({})]);
      apiMock.mockRejectedValueOnce(new ApiRequestError('x', { status: 503, code: 'service_unavailable' }));
      render(<ApiTokensPage />, { wrapper: InStore });
      expect(await screen.findByText(/Couldn’t load your tokens/)).toBeDefined();
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(within(await table()).getAllByRole('row')).toHaveLength(2);
    });
  });

  describe('creating', () => {
    it('asks for a name before anything is sent', async () => {
      const { user } = setup();
      const box = await openDialog(user);
      await user.click(within(box).getByRole('button', { name: 'Create token' }));
      expect(within(box).getByText(/Give the token a name/)).toBeDefined();
      expect(document.activeElement).toBe(within(box).getByRole('textbox', { name: 'Name' }));
      expect(posts()).toHaveLength(0);
    });

    it('defaults to Read only and 30 days, and sends the name, access and expiry chosen', async () => {
      const { user } = setup();
      const box = await openDialog(user);
      expect(isChecked(within(box).getByRole('radio', { name: 'Read only' }))).toBe(true);
      expect(isChecked(within(box).getByRole('radio', { name: '30 days' }))).toBe(true);
      expect(
        within(box)
          .getAllByRole('radio')
          .map((radio) => radio.textContent),
      ).toEqual(['Read only', 'Read and write', '7 days', '30 days', '90 days', '365 days']);
      await user.type(within(box).getByRole('textbox', { name: 'Name' }), '  Claude on my laptop ');
      await user.click(within(box).getByRole('radio', { name: 'Read and write' }));
      await user.click(within(box).getByRole('radio', { name: '365 days' }));
      await user.click(within(box).getByRole('button', { name: 'Create token' }));
      expect(apiMock).toHaveBeenCalledWith('post', '/api/tokens', {
        body: { name: 'Claude on my laptop', scope: 'read_write', expiresInDays: 365 },
      });
    });

    it('reveals the secret in the same dialog, read-only, with the warning and Copy', async () => {
      const { user } = setup();
      const box = await create(user, 'CI');
      const field = within(box).getByRole('textbox', { name: 'Token' }) as HTMLInputElement;
      expect(field.value).toBe(SECRET);
      expect(field.readOnly).toBe(true);
      expect(within(box).getByText('Copy it now. You won’t be able to see it again.')).toBeDefined();
      expect(within(box).queryByRole('button', { name: 'Cancel' })).toBeNull();
    });

    it('copies the secret to the clipboard and says Copied', async () => {
      const { user, writeText } = setup();
      const box = await create(user, 'CI');
      await user.click(within(box).getByRole('button', { name: 'Copy' }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(SECRET));
      expect(within(box).getByRole('button', { name: 'Copied' })).toBeDefined();
      expect(toast).toHaveBeenCalledWith('Token copied');
    });

    it('says so, and keeps the secret to copy by hand, when the browser refuses the clipboard', async () => {
      const { user } = setup(
        [],
        vi.fn(async () => Promise.reject(new Error('denied'))),
      );
      const box = await create(user, 'CI');
      await user.click(within(box).getByRole('button', { name: 'Copy' }));
      expect(await within(box).findByText(/Your browser blocked copying/)).toBeDefined();
      expect((within(box).getByRole('textbox', { name: 'Token' }) as HTMLInputElement).value).toBe(SECRET);
    });

    it('ignores Esc while the secret is shown, and closes only with Done', async () => {
      const { user } = setup();
      const box = await create(user, 'CI');
      await user.keyboard('{Escape}');
      expect(screen.getByRole('dialog')).toBe(box);
      expect((within(box).getByRole('textbox', { name: 'Token' }) as HTMLInputElement).value).toBe(SECRET);
      await user.click(within(box).getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('ignores Esc while the token is being made, so its secret is not lost', async () => {
      const { user } = setup();
      const box = await openDialog(user);
      await user.type(within(box).getByRole('textbox', { name: 'Name' }), 'CI');
      let answer: (value: unknown) => void = () => {};
      apiMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      );
      await user.click(within(box).getByRole('button', { name: 'Create token' }));
      await user.keyboard('{Escape}');
      expect(screen.getByRole('dialog')).toBe(box);
      answer({ token: token({ name: 'CI' }), secret: SECRET });
      expect(((await within(box).findByRole('textbox', { name: 'Token' })) as HTMLInputElement).value).toBe(SECRET);
    });

    /** Sends the form to a server that doesn't answer, and waits until the dialog unlocks. */
    async function stall() {
      const { user } = setup();
      const box = await openDialog(user);
      await user.type(within(box).getByRole('textbox', { name: 'Name' }), 'CI');
      let answer: () => void = () => {};
      const made = token({ id: '0193f300-0000-7000-8000-000000000999', name: 'CI' });
      apiMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = () => resolve({ token: made, secret: SECRET });
          }),
      );
      const lists = () => apiMock.mock.calls.filter(([method]) => method === 'get').length;
      const before = lists();
      vi.useFakeTimers();
      try {
        fireEvent.click(within(box).getByRole('button', { name: 'Create token' }));
        await act(() => vi.advanceTimersByTimeAsync(30_000));
      } finally {
        // A frame still waiting on the fake clock would never run, and Base UI moves focus on frames: every later
        // dialog of this file would be left without it. A frame can ask for another once React has drawn, so a few
        // of them are run.
        for (let frame = 0; frame < 4; frame++) await act(() => vi.advanceTimersByTimeAsync(50));
        vi.useRealTimers();
      }
      expect(within(box).getByRole('alert').textContent).toContain('The token may still be made');
      expect(lists()).toBe(before + 1);
      return { user, box, made, answer: () => act(async () => answer()) };
    }

    it('lets the dialog be closed when no answer comes, and lists a token that was made after that', async () => {
      const { user, answer } = await stall();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await answer();
      expect(within(await table()).getAllByRole('rowheader')).toHaveLength(1);
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('“CI” was made after all'));
      expect(document.body.textContent).not.toContain(SECRET);
    });

    it('still shows the secret of an answer that comes late to the open dialog', async () => {
      const { box, answer } = await stall();
      await answer();
      expect((within(box).getByRole('textbox', { name: 'Token' }) as HTMLInputElement).value).toBe(SECRET);
    });

    it('closes on Esc again after the server refused', async () => {
      const { user } = setup();
      const box = await openDialog(user);
      await user.type(within(box).getByRole('textbox', { name: 'Name' }), 'CI');
      apiMock.mockRejectedValueOnce(new ApiRequestError('x', { status: 409, code: 'conflict' }));
      await user.click(within(box).getByRole('button', { name: 'Create token' }));
      await within(box).findByRole('alert');
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('ignores a click on the backdrop while the secret is shown', async () => {
      const { user } = setup();
      const box = await create(user, 'CI');
      const backdrop = document.body.querySelector('[role="presentation"]');
      await user.click((backdrop ?? document.body) as HTMLElement);
      expect(screen.getByRole('dialog')).toBe(box);
    });

    it('forgets the secret after Done: it is not on the page, after re-rendering or when the list is fetched again', async () => {
      const { user, view } = setup();
      const box = await create(user, 'CI');
      await user.click(within(box).getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(document.body.textContent).not.toContain(SECRET);
      view.rerender(<ApiTokensPage />);
      expect(document.body.textContent).not.toContain(SECRET);
      // The token is in the list, with no secret, and nothing in the dialog's place when it is opened again.
      expect(within(await table()).getAllByRole('row')[1]?.textContent).toContain('CI');
      await user.click(headerCreate());
      const again = await dialog();
      expect(within(again).queryByRole('textbox', { name: 'Token' })).toBeNull();
      expect(document.body.textContent).not.toContain(SECRET);
    });

    it('keeps the secret out of storage, the address and the page title', async () => {
      const { user } = setup();
      await create(user, 'CI');
      expect(JSON.stringify({ ...localStorage })).not.toContain('tq_pat_');
      expect(JSON.stringify({ ...sessionStorage })).not.toContain('tq_pat_');
      expect(window.location.href).not.toContain('tq_pat_');
      expect(document.title).not.toContain('tq_pat_');
    });

    it('says when the limit of 20 active tokens is reached (409), and keeps what was typed', async () => {
      const { user } = setup();
      const box = await openDialog(user);
      await user.type(within(box).getByRole('textbox', { name: 'Name' }), 'CI');
      apiMock.mockRejectedValueOnce(new ApiRequestError('x', { status: 409, code: 'conflict' }));
      await user.click(within(box).getByRole('button', { name: 'Create token' }));
      expect(await within(box).findByText('You have 20 active tokens. Revoke one first.')).toBeDefined();
      expect((within(box).getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('CI');
    });

    it('says when too many tokens were made (429) with the wait, and when there is no connection', async () => {
      const { user } = setup();
      const box = await openDialog(user);
      await user.type(within(box).getByRole('textbox', { name: 'Name' }), 'CI');
      apiMock.mockRejectedValueOnce(
        new ApiRequestError('x', { status: 429, code: 'rate_limited', retryAfterSeconds: 600 }),
      );
      await user.click(within(box).getByRole('button', { name: 'Create token' }));
      expect(await within(box).findByText('You made too many tokens. Try again in 10 minutes.')).toBeDefined();
      apiMock.mockRejectedValueOnce(new ApiRequestError('x', { status: 0, code: 'network_error' }));
      await user.click(within(box).getByRole('button', { name: 'Create token' }));
      expect(await within(box).findByText('Needs a connection')).toBeDefined();
    });
  });

  describe('revoking', () => {
    it('asks first, then calls DELETE, waits for the server and removes the row', async () => {
      const { user } = setup([token({})]);
      await table();
      await user.click(screen.getByRole('button', { name: 'Revoke Claude on my laptop' }));
      const confirm = await screen.findByRole('alertdialog', { name: 'Revoke “Claude on my laptop”?' });
      expect(confirm.textContent).toContain('Anything using it stops working right away. This can’t be undone.');
      expect(apiMock).not.toHaveBeenCalledWith('delete', expect.anything(), expect.anything());
      await user.click(within(confirm).getByRole('button', { name: 'Revoke Claude on my laptop' }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Revoked Claude on my laptop'));
      expect(apiMock).toHaveBeenCalledWith('delete', '/api/tokens/{tokenId}', {
        path: { tokenId: '0193f300-0000-7000-8000-000000000001' },
      });
      expect(await screen.findByText(/No API tokens yet/)).toBeDefined();
    });

    it('puts focus on the next row once the row is gone, not on the body', async () => {
      const second = token({ id: '0193f300-0000-7000-8000-000000000002', name: 'CI' });
      const { user } = setup([token({}), second]);
      await table();
      await user.click(screen.getByRole('button', { name: 'Revoke Claude on my laptop' }));
      const confirm = await screen.findByRole('alertdialog');
      await user.click(within(confirm).getByRole('button', { name: 'Revoke Claude on my laptop' }));
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Revoke CI' })));
    });

    it('still puts focus on the next row when Tab wrapped inside the dialog before confirming', async () => {
      const second = token({ id: '0193f300-0000-7000-8000-000000000002', name: 'CI' });
      const { user } = setup([token({}), second]);
      await table();
      await user.click(screen.getByRole('button', { name: 'Revoke Claude on my laptop' }));
      const confirm = await screen.findByRole('alertdialog');
      const confirmButton = within(confirm).getByRole('button', { name: 'Revoke Claude on my laptop' });
      await waitFor(() => expect(document.activeElement).toBe(within(confirm).getByRole('button', { name: 'Cancel' })));
      // Back from the first button: past the dialog's focus guard and round to the last.
      await user.tab({ shift: true });
      await waitFor(() => expect(document.activeElement).toBe(confirmButton));
      await user.keyboard('{Enter}');
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Revoke CI' })));
    });

    it('does not remove the row before the server answers', async () => {
      const { user } = setup([token({})]);
      await table();
      let answer: (value: unknown) => void = () => {};
      apiMock.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      await user.click(screen.getByRole('button', { name: 'Revoke Claude on my laptop' }));
      const confirm = await screen.findByRole('alertdialog');
      await user.click(within(confirm).getByRole('button', { name: 'Revoke Claude on my laptop' }));
      expect(screen.queryByText(/No API tokens yet/)).toBeNull();
      await act(async () => answer(token({})));
      expect(await screen.findByText(/No API tokens yet/)).toBeDefined();
    });

    it('keeps the token and says so when the revoke fails', async () => {
      const { user } = setup([token({})]);
      await table();
      apiMock.mockRejectedValueOnce(new ApiRequestError('x', { status: 503, code: 'service_unavailable' }));
      await user.click(screen.getByRole('button', { name: 'Revoke Claude on my laptop' }));
      const confirm = await screen.findByRole('alertdialog');
      await user.click(within(confirm).getByRole('button', { name: 'Revoke Claude on my laptop' }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Couldn’t revoke Claude on my laptop. Try again.'));
      // The dialog stays open, so the person can try again or cancel.
      await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
      expect(within(await table()).getAllByRole('row')).toHaveLength(2);
    });

    it('does nothing when the person cancels', async () => {
      const { user } = setup([token({})]);
      await table();
      await user.click(screen.getByRole('button', { name: 'Revoke Claude on my laptop' }));
      const confirm = await screen.findByRole('alertdialog');
      await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
      expect(apiMock).not.toHaveBeenCalledWith('delete', expect.anything(), expect.anything());
      expect(within(await table()).getAllByRole('row')).toHaveLength(2);
    });
  });

  it('sends no request with an Authorization header: the web app uses the session cookie only', async () => {
    const { user } = setup([token({})]);
    await table();
    const box = await create(user, 'CI');
    await user.click(within(box).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getAllByRole('button', { name: 'Revoke Claude on my laptop' })[0] as HTMLElement);
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Revoke Claude on my laptop' }));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('delete', expect.anything(), expect.anything()));
    expect(apiMock.mock.calls.length).toBeGreaterThanOrEqual(3);
    for (const [, , options] of apiMock.mock.calls as [string, string, Options | undefined][]) {
      const names = Object.keys(options?.headers ?? {}).map((name) => name.toLowerCase());
      expect(names).not.toContain('authorization');
    }
  });
});
