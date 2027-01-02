// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { ApiRequestError } from '../lib/api/error';
import * as githubApp from '../lib/git/github-app';
import { toast } from '../lib/toast';
import { GithubAccountSection } from './github-account-section';

vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/git/github-app', async (original) => ({ ...(await original<typeof githubApp>()), leaveTo: vi.fn() }));

const calls = () => vi.mocked(api).mock.calls as unknown as [string, string, { body?: unknown }?][];

function setup() {
  const user = userEvent.setup();
  render(
    <StrictMode>
      <GithubAccountSection />
    </StrictMode>,
  );
  return { user };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('GithubAccountSection', () => {
  it('draws nothing in a workspace with no GitHub App', async () => {
    vi.mocked(api).mockResolvedValue({ available: false, login: null } as never);
    setup();
    await waitFor(() => expect(api).toHaveBeenCalled());
    expect(screen.queryByRole('heading', { name: 'GitHub account' })).toBeNull();
  });

  it('draws nothing when the server has no GitHub App', async () => {
    vi.mocked(api).mockRejectedValue(new ApiRequestError('Not found', { code: 'not_found', status: 404 }));
    setup();
    await waitFor(() => expect(api).toHaveBeenCalled());
    expect(screen.queryByRole('heading', { name: 'GitHub account' })).toBeNull();
    expect(toast).not.toHaveBeenCalled();
  });

  it('sends the person to GitHub to sign in', async () => {
    vi.mocked(api).mockImplementation((async (method: string) =>
      method === 'get'
        ? { available: true, login: null }
        : { url: 'https://github.com/login/oauth/authorize?state=s' }) as never);
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Connect GitHub account' }));
    await waitFor(() =>
      expect(githubApp.leaveTo).toHaveBeenCalledWith('https://github.com/login/oauth/authorize?state=s'),
    );
  });

  it('connects with the code GitHub came back with, once', async () => {
    window.history.replaceState(null, '', `/?code=abc123&state=${'s'.repeat(43)}`);
    vi.mocked(api).mockImplementation((async (method: string) =>
      method === 'get' ? { available: true, login: null } : { available: true, login: 'octocat' }) as never);
    setup();
    expect(await screen.findByText('octocat')).toBeTruthy();
    expect(window.location.search).toBe('');
    expect(calls().filter(([method]) => method === 'post')).toHaveLength(1);
    expect(toast).toHaveBeenCalledWith('GitHub account connected');
  });

  it('disconnects', async () => {
    vi.mocked(api).mockImplementation((async (method: string) =>
      method === 'get' ? { available: true, login: 'octocat' } : { available: true, login: null }) as never);
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByRole('button', { name: 'Connect GitHub account' })).toBeTruthy();
  });
});
