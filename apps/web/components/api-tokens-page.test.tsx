// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApiToken } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { ApiRequestError } from '../lib/api/error';
import { setViewportWidth } from '../lib/testing/viewport';
import { toast } from '../lib/toast';
import { ApiTokensPage } from './api-tokens-page';

vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const apiMock = vi.mocked(api) as unknown as ReturnType<typeof vi.fn>;
const SECRET = `tq_${'A'.repeat(43)}`;
const DAY = 86_400_000;

const token = (overrides: Partial<ApiToken>): ApiToken => ({
  id: '0193f300-0000-7000-8000-000000000001',
  name: 'Claude on my laptop',
  scope: 'read',
  expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
  lastUsedAt: null,
  createdAt: new Date(Date.now() - DAY).toISOString(),
  ...overrides,
});

/** The server's side: the tokens it holds, and what each call does. */
function server(initial: ApiToken[] = []) {
  let tokens = [...initial];
  apiMock.mockImplementation(
    async (method: string, path: string, options?: { body?: Record<string, unknown>; path?: { tokenId: string } }) => {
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
    },
  );
}

function setup(initial: ApiToken[] = [], writeText = vi.fn(async (_text: string) => undefined)) {
  server(initial);
  const user = userEvent.setup();
  // After `userEvent.setup()`, which installs a clipboard of its own.
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  render(<ApiTokensPage />);
  return { user, writeText };
}

/** The first load is over, whether or not there are tokens. */
const loaded = () => waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
const list = () => screen.findByRole('list', { name: 'Your tokens' });
const createButton = () => screen.getByRole('button', { name: 'Create token' });
const nameField = () => screen.getByRole('textbox', { name: 'Name' });

describe('ApiTokensPage', () => {
  beforeEach(() => {
    setViewportWidth(1440);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('has the page title and says what a token is', async () => {
    setup();
    expect(screen.getByRole('heading', { level: 1, name: 'API tokens' })).toBeDefined();
    expect(screen.getByText(/Treat it like a password/)).toBeDefined();
    expect(await screen.findByText('You have no tokens yet.')).toBeDefined();
  });

  it('lists the tokens with their access, last use and expiry, and an expired one as expired', async () => {
    setup([
      token({
        id: '0193f300-0000-7000-8000-000000000002',
        name: 'Deploy script',
        scope: 'read_write',
        lastUsedAt: new Date().toISOString(),
      }),
      token({ name: 'Old', expiresAt: new Date(Date.now() - DAY).toISOString() }),
    ]);
    const rows = within(await list()).getAllByRole('listitem');
    expect(rows[0]?.textContent).toContain('Deploy script');
    expect(rows[0]?.textContent).toMatch(/Read and write · Last used .* · Expires /);
    expect(rows[1]?.textContent).toMatch(/Read · Never used · Expired /);
  });

  it('shows no secret in the list', async () => {
    setup([token({})]);
    await list();
    expect(document.body.textContent).not.toContain('tq_');
  });

  describe('creating', () => {
    it('asks for a name before anything is sent', async () => {
      const { user } = setup();
      await loaded();
      await user.click(createButton());
      expect(screen.getByText(/Give the token a name/)).toBeDefined();
      expect(document.activeElement).toBe(nameField());
      expect(apiMock).not.toHaveBeenCalledWith('post', '/api/tokens', expect.anything());
    });

    it('sends the name, access and expiry, and shows the secret once with Copy', async () => {
      const { user } = setup();
      await loaded();
      await user.type(nameField(), '  Claude on my laptop ');
      await user.click(screen.getByRole('radio', { name: 'Read and write' }));
      await user.click(screen.getByRole('radio', { name: '90 days' }));
      await user.click(createButton());

      expect(apiMock).toHaveBeenCalledWith('post', '/api/tokens', {
        body: { name: 'Claude on my laptop', scope: 'read_write', expiresInDays: 90 },
      });
      const field = (await screen.findByRole('textbox', { name: 'Token' })) as HTMLInputElement;
      expect(field.value).toBe(SECRET);
      expect(field.readOnly).toBe(true);
      expect(screen.getByText(/the only time the token is shown/)).toBeDefined();
      // The form is empty again and the token is in the list, without its secret.
      expect((nameField() as HTMLInputElement).value).toBe('');
      expect(within(await list()).getAllByRole('listitem')[0]?.textContent).toContain('Claude on my laptop');
      expect(within(await list()).queryByText(SECRET)).toBeNull();
    });

    it('copies the secret to the clipboard', async () => {
      const { user, writeText } = setup();
      await loaded();
      await user.type(nameField(), 'CI');
      await user.click(createButton());
      await user.click(await screen.findByRole('button', { name: 'Copy' }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(SECRET));
      expect(screen.getByRole('button', { name: 'Copied' })).toBeDefined();
      expect(toast).toHaveBeenCalledWith('Token copied');
    });

    it('says so, and keeps the secret to copy by hand, when the browser refuses the clipboard', async () => {
      const { user } = setup(
        [],
        vi.fn(async () => Promise.reject(new Error('denied'))),
      );
      await loaded();
      await user.type(nameField(), 'CI');
      await user.click(createButton());
      await user.click(await screen.findByRole('button', { name: 'Copy' }));
      expect(await screen.findByText(/Your browser blocked copying/)).toBeDefined();
      expect((screen.getByRole('textbox', { name: 'Token' }) as HTMLInputElement).value).toBe(SECRET);
    });

    it('makes no second token while a secret is on the screen, so an uncopied secret is never replaced', async () => {
      const { user } = setup();
      await loaded();
      await user.type(nameField(), 'first');
      await user.click(createButton());
      await screen.findByRole('textbox', { name: 'Token' });
      await user.type(nameField(), 'second');
      expect(createButton().getAttribute('aria-disabled')).toBe('true');
      expect(screen.getByText(/before you make another token/)).toBeDefined();
      await user.click(createButton());
      await user.type(nameField(), '{Enter}');
      expect(apiMock.mock.calls.filter(([method]) => method === 'post')).toHaveLength(1);
      // Once the person has it, the form works again.
      await user.click(screen.getByRole('button', { name: 'I have copied it' }));
      await user.click(createButton());
      await waitFor(() => expect(apiMock.mock.calls.filter(([method]) => method === 'post')).toHaveLength(2));
    });

    it('forgets the secret when the person says they have it', async () => {
      const { user } = setup();
      await loaded();
      await user.type(nameField(), 'CI');
      await user.click(createButton());
      await user.click(await screen.findByRole('button', { name: 'I have copied it' }));
      expect(screen.queryByRole('textbox', { name: 'Token' })).toBeNull();
      expect(document.body.textContent).not.toContain(SECRET);
      expect(within(await list()).getAllByRole('listitem')).toHaveLength(1);
    });

    it('says when there were too many tokens made, and when there is no connection', async () => {
      const { user } = setup();
      await loaded();
      await user.type(nameField(), 'CI');
      apiMock.mockRejectedValueOnce(
        new ApiRequestError('x', { status: 429, code: 'rate_limited', retryAfterSeconds: 600 }),
      );
      await user.click(createButton());
      expect(await screen.findByText('You made too many tokens. Try again in 10 minutes.')).toBeDefined();
      apiMock.mockRejectedValueOnce(new ApiRequestError('x', { status: 0, code: 'network_error' }));
      await user.click(createButton());
      expect(await screen.findByText('Needs a connection')).toBeDefined();
      // What was typed stays.
      expect((nameField() as HTMLInputElement).value).toBe('CI');
    });
  });

  describe('revoking', () => {
    it('asks first, then revokes at once and drops the token from the list', async () => {
      const { user } = setup([token({})]);
      await list();
      await user.click(screen.getByRole('button', { name: 'Revoke Claude on my laptop' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Revoke Claude on my laptop?' });
      expect(dialog.textContent).toContain('stops working at once');
      expect(apiMock).not.toHaveBeenCalledWith('delete', expect.anything(), expect.anything());
      await user.click(within(dialog).getByRole('button', { name: 'Revoke Claude on my laptop' }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Revoked Claude on my laptop'));
      expect(apiMock).toHaveBeenCalledWith('delete', '/api/tokens/{tokenId}', {
        path: { tokenId: '0193f300-0000-7000-8000-000000000001' },
      });
      expect(await screen.findByText('You have no tokens yet.')).toBeDefined();
    });

    it('keeps the token and says so when the revoke fails', async () => {
      const { user } = setup([token({})]);
      await list();
      apiMock.mockRejectedValueOnce(new ApiRequestError('x', { status: 500, code: 'service_unavailable' }));
      await user.click(screen.getByRole('button', { name: 'Revoke Claude on my laptop' }));
      const dialog = await screen.findByRole('alertdialog');
      await user.click(within(dialog).getByRole('button', { name: 'Revoke Claude on my laptop' }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Couldn’t revoke Claude on my laptop. Try again.'));
      // The dialog stays open, so the person can try again or cancel.
      await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
      expect(within(await list()).getAllByRole('listitem')).toHaveLength(1);
    });

    it('does nothing when the person cancels', async () => {
      const { user } = setup([token({})]);
      await list();
      await user.click(screen.getByRole('button', { name: 'Revoke Claude on my laptop' }));
      const dialog = await screen.findByRole('alertdialog');
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(apiMock).not.toHaveBeenCalledWith('delete', expect.anything(), expect.anything());
      expect(within(await list()).getAllByRole('listitem')).toHaveLength(1);
    });
  });

  it('offers Try again when the list does not load', async () => {
    const user = userEvent.setup();
    server([token({})]);
    apiMock.mockRejectedValueOnce(new ApiRequestError('x', { status: 500, code: 'service_unavailable' }));
    render(<ApiTokensPage />);
    expect(await screen.findByText(/Couldn’t load your tokens/)).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(within(await list()).getAllByRole('listitem')).toHaveLength(1);
  });
});
