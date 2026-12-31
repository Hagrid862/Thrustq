// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DataImport } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { ApiRequestError } from '../lib/api/error';
import { id } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarStore } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { ImportPage } from './import-page';
import { fakeEngine } from './issue-picker-testing';

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/settings/import',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('./shell-header', async (original) => ({
  ...(await original<typeof import('./shell-header')>()),
  ShellHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

const base: DataImport = {
  id: '0193f500-0000-7000-8000-000000000001',
  source: 'github',
  status: 'connected',
  mine: true,
  containers: [{ id: 'acme/web', name: 'acme/web', private: true }],
  container: null,
  projectId: null,
  preview: null,
  progress: null,
  report: null,
  error: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  finishedAt: null,
};

const summary = (value: DataImport) => {
  const { containers, projectId, preview, progress, ...rest } = value;
  return rest;
};

function setup(userId: string) {
  const user = userEvent.setup();
  render(
    <StoreProvider store={sidebarStore()}>
      <SyncIdentityProvider value={{ userId, workspaceId: id('1') }}>
        <SyncEngineProvider value={fakeEngine().engine}>
          <ImportPage workspace="acme" />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ImportPage', () => {
  it('connects with the token, which it then forgets', async () => {
    vi.mocked(api).mockImplementation((async (method: string) => (method === 'get' ? { imports: [] } : base)) as never);
    const { user } = setup(ANA);
    const token = (await screen.findByLabelText('Personal access token')) as HTMLInputElement;
    expect(token.type).toBe('password');
    await user.type(token, 'github_pat_1234567890');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('button', { name: 'Preview' })).toBeTruthy();
    expect(vi.mocked(api).mock.calls.find(([method]) => method === 'post')?.[2]).toMatchObject({
      body: { source: 'github', token: 'github_pat_1234567890' },
    });
    await waitFor(() => expect(screen.queryByDisplayValue('github_pat_1234567890')).toBeNull());
  });

  it('shows what the source said about a token, and asks for one when there is none', async () => {
    vi.mocked(api).mockImplementation((async (method: string) => {
      if (method === 'get') return { imports: [] };
      throw new ApiRequestError('GitHub did not accept the token', { code: 'bad_request', status: 400 });
    }) as never);
    const { user } = setup(ANA);
    await user.click(await screen.findByRole('button', { name: 'Connect' }));
    expect(screen.getByText('Paste the GitHub token.')).toBeTruthy();
    await user.type(screen.getByLabelText('Personal access token'), 'wrong-token-000');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText('GitHub did not accept the token')).toBeTruthy();
  });

  it('goes on with the open import: the preview, with what it asks before it starts', async () => {
    const ready: DataImport = {
      ...base,
      status: 'ready',
      container: 'acme/web',
      preview: {
        counts: { issues: 3, comments: 2, subIssues: 1, alreadyImported: 1, pullRequestsSkipped: 1 },
        states: [{ key: 'open', name: 'Open', count: 3, suggested: 'todo' }],
        labels: [],
        people: [],
        sample: [
          {
            ref: '#1',
            title: 'Login breaks',
            stateKey: 'open',
            assigneeKey: null,
            labelKeys: [],
            priority: null,
            imported: false,
          },
        ],
      },
    };
    vi.mocked(api).mockImplementation((async (_method: string, path: string) =>
      path === '/api/imports' ? { imports: [summary(ready)] } : ready) as never);
    const { user } = setup(ANA);
    await user.click(await screen.findByRole('button', { name: 'Import 2 issues' }));
    expect(screen.getByText('Pick the project the issues go into.')).toBeTruthy();
    expect(screen.getByText('Login breaks')).toBeTruthy();
    expect(vi.mocked(api).mock.calls.some(([method]) => method === 'post')).toBe(false);
  });

  it('follows a running import to its report', async () => {
    const running: DataImport = {
      ...base,
      status: 'importing',
      container: 'acme/web',
      containers: [],
      progress: { phase: 'issues', done: 1, total: 3 },
    };
    const done: DataImport = {
      ...running,
      status: 'done',
      progress: null,
      report: {
        issuesCreated: 3,
        issuesSkipped: 0,
        commentsCreated: 2,
        labelsCreated: 1,
        unassigned: 0,
        failed: 0,
        failures: [],
      },
    };
    let reads = 0;
    vi.mocked(api).mockImplementation((async (_method: string, path: string) => {
      if (path === '/api/imports') return { imports: [summary(running)] };
      reads += 1;
      return reads === 1 ? running : done;
    }) as never);
    setup(ANA);
    expect(await screen.findByText('Importing issues: 1 of 3')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Import progress' })).toBeTruthy();
    expect(await screen.findByText('Imported 3 issues from acme/web.', {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import more' })).toBeTruthy();
  });

  it('leaves out of the earlier imports a draft that was given up', async () => {
    const given: DataImport = { ...base, status: 'canceled', source: 'linear', containers: [] };
    const failed: DataImport = {
      ...base,
      id: '0193f500-0000-7000-8000-000000000002',
      status: 'failed',
      containers: [],
      error: 'expired',
    };
    vi.mocked(api).mockImplementation((async () => ({ imports: [summary(given), summary(failed)] })) as never);
    setup(ANA);
    expect(await screen.findByText('Failed')).toBeTruthy();
    expect(screen.queryByText('Canceled')).toBeNull();
  });

  it('is not there for a member', async () => {
    setup(BEN);
    expect(screen.queryByRole('heading', { name: 'Import issues' })).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });
});
