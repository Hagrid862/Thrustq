// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GithubApp, GithubSync } from '@thrustq/shared';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { ApiRequestError } from '../lib/api/error';
import { rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { OTHER_TEAM, sidebarStore } from '../lib/store/sidebar-fixture';
import { toast } from '../lib/toast';
import { GithubAppSection } from './github-app-section';

vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const app: GithubApp = {
  id: '0193f500-0000-7000-8000-000000000001',
  name: 'Thrustq Acme',
  owner: 'acme',
  url: 'https://github.com/apps/thrustq-acme',
  installUrl: 'https://github.com/apps/thrustq-acme/installations/new',
  linkComments: true,
  linkCommits: true,
  lastDeliveryAt: null,
  paused: false,
  unreadable: false,
  createdAt: '2026-12-01T00:00:00.000Z',
};

const sync: GithubSync = {
  id: '0193f500-0000-7000-8000-000000000002',
  repository: 'acme/web',
  repositoryPrivate: true,
  projectId: WEB,
  direction: 'two_way',
  paused: null,
  problem: null,
  createdAt: '2026-12-01T00:00:00.000Z',
};

const installations = {
  installations: [
    {
      id: 7,
      account: 'acme',
      manageUrl: 'https://github.com/organizations/acme/settings/installations/7',
      repositories: [
        { id: 11, name: 'acme/web', private: true },
        { id: 12, name: 'acme/site', private: false },
      ],
    },
  ],
};

type Call = [string, string, Record<string, unknown>?];

/** Answers by method and path; an entry that is an `Error` is thrown. */
function serve(answers: Record<string, unknown>) {
  vi.mocked(api).mockImplementation((async (method: string, path: string) => {
    const answer = answers[`${method} ${path.replace('/api/integrations/github-app', '')}`];
    if (answer instanceof Error) throw answer;
    if (answer === undefined) throw new Error(`unexpected ${method} ${path}`);
    return answer;
  }) as never);
}
const calls = () => vi.mocked(api).mock.calls as unknown as Call[];
const bodyOf = (method: string) => calls().find(([made]) => made === method)?.[2]?.body;

/** Public teams, so that the fixture's public projects can sync both ways. */
const store = () =>
  sidebarStore({
    team: [
      { ...rows.team(), name: 'Web', access: 'public' },
      { ...rows.team(OTHER_TEAM), name: 'Apps', access: 'public' },
    ],
  });

function setup() {
  const user = userEvent.setup();
  render(
    <StrictMode>
      <StoreProvider store={store()}>
        <GithubAppSection />
      </StoreProvider>
    </StrictMode>,
  );
  return { user };
}

async function pick(user: ReturnType<typeof userEvent.setup>, field: string, option: RegExp) {
  await user.click(await screen.findByRole('combobox', { name: field }));
  await user.click(await screen.findByRole('option', { name: option }));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('GithubAppSection', () => {
  it('draws nothing when the server has no GitHub App', async () => {
    serve({ 'get ': new ApiRequestError('Not found', { code: 'not_found', status: 404 }) });
    setup();
    await waitFor(() => expect(api).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'GitHub App' })).toBeNull());
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('posts the manifest to GitHub, for an organization', async () => {
    serve({
      'get ': { app: null, syncs: [] },
      'post /manifest': {
        action: 'https://github.com/organizations/acme/settings/apps/new?state=s',
        manifest: '{"a":1}',
      },
    });
    let posted: { action: string; manifest: unknown } | undefined;
    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
      posted = { action: this.action, manifest: new FormData(this).get('manifest') };
    });
    const { user } = setup();
    await user.click(await screen.findByRole('radio', { name: 'An organization' }));
    await user.click(screen.getByRole('button', { name: 'Register GitHub App' }));
    expect(screen.getByText(/Type the organization’s name/)).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'Organization' }), 'acme');
    await user.click(screen.getByRole('button', { name: 'Register GitHub App' }));
    await waitFor(() =>
      expect(posted).toEqual({
        action: 'https://github.com/organizations/acme/settings/apps/new?state=s',
        manifest: '{"a":1}',
      }),
    );
    expect(bodyOf('post')).toEqual({ organization: 'acme' });
  });

  it('sends the code GitHub came back with once, and takes it out of the address', async () => {
    // No workspace in the address: the requests need no lookup of one.
    window.history.replaceState(null, '', `/?code=abc123&state=${'s'.repeat(43)}`);
    serve({ 'get ': { app, syncs: [] }, 'post /conversion': app });
    setup();
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining('registered')));
    expect(window.location.search).toBe('');
    const sent = calls().filter(([method]) => method === 'post');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.[2]?.body).toEqual({ code: 'abc123', state: 's'.repeat(43) });
  });

  it('lists the syncs, says why one is paused, and resumes it', async () => {
    serve({
      'get ': { app, syncs: [{ ...sync, paused: 'repository_public', repositoryPrivate: false }] },
      'post /syncs/{syncId}/resume': { ...sync, repositoryPrivate: false },
    });
    const { user } = setup();
    const list = await screen.findByRole('list', { name: 'Synced repositories' });
    expect(list.textContent).toContain('Web · Triage · Both ways · Public repository');
    expect(list.textContent).toContain('the repository is public now');
    await user.click(screen.getByRole('button', { name: 'Resume acme/web' }));
    await waitFor(() => expect(list.textContent).not.toContain('Paused'));
  });

  it('asks before a public repository is synced', async () => {
    serve({ 'get ': { app, syncs: [] }, 'get /installations': installations, 'post /syncs': sync });
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Sync a repository' }));
    await pick(user, 'Repository', /acme\/site \(public\)/);
    await pick(user, 'Project', /Web · Triage/);
    await user.click(screen.getByRole('button', { name: 'Start syncing' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Confirm');
    await user.click(screen.getByRole('checkbox', { name: /The repository is public/ }));
    await user.click(screen.getByRole('button', { name: 'Start syncing' }));
    await waitFor(() =>
      expect(bodyOf('post')).toEqual({
        installationId: 7,
        repositoryId: 12,
        projectId: WEB,
        direction: 'two_way',
        publicConfirmed: true,
      }),
    );
  });

  it('only imports into a private project, and shows why the server refused', async () => {
    serve({
      'get ': { app, syncs: [] },
      'get /installations': installations,
      'post /syncs': new ApiRequestError('This repository is already synced', { code: 'conflict', status: 409 }),
    });
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Sync a repository' }));
    await pick(user, 'Repository', /^acme\/web$/);
    await pick(user, 'Project', /Security/);
    const both = screen.getByRole('radio', { name: 'Both ways' });
    expect(both.matches(':disabled') || both.getAttribute('aria-disabled') === 'true').toBe(true);
    await user.click(screen.getByRole('button', { name: 'Start syncing' }));
    expect((await screen.findByRole('alert')).textContent).toBe('This repository is already synced.');
    expect(bodyOf('post')).toMatchObject({ direction: 'import' });
  });

  it('stops a sync after asking', async () => {
    serve({ 'get ': { app, syncs: [sync] }, 'delete /syncs/{syncId}': { app, syncs: [] } });
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Stop syncing acme/web' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Stop syncing' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Stopped syncing acme/web'));
  });

  it('offers to take a paused app over', async () => {
    serve({ 'get ': { app: { ...app, paused: true }, syncs: [] }, 'post /take-over': app });
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Take over' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});
