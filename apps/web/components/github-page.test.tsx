// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { id } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarStore } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { GithubPage } from './github-page';
import { fakeEngine } from './issue-picker-testing';

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/settings/github',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
// It reads the server too, and has tests of its own.
vi.mock('./sentry-connection', () => ({ SentryConnection: () => null }));
vi.mock('./github-app-section', () => ({ GithubAppSection: () => null }));
vi.mock('./shell-header', async (original) => ({
  ...(await original<typeof import('./shell-header')>()),
  ShellHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

const integration = {
  id: '0193f500-0000-7000-8000-000000000001',
  webhookUrl: 'https://app.thrustq.test/api/integrations/github/0193f500-0000-7000-8000-000000000001/webhook',
  gitlabWebhookUrl: 'https://app.thrustq.test/api/integrations/gitlab/0193f500-0000-7000-8000-000000000001/webhook',
  linkCommits: true,
  lastDeliveryAt: null,
  paused: false,
  createdAt: '2026-12-01T00:00:00.000Z',
};

function setup(userId: string) {
  const user = userEvent.setup();
  render(
    <StoreProvider store={sidebarStore()}>
      <SyncIdentityProvider value={{ userId, workspaceId: id('1') }}>
        <SyncEngineProvider value={fakeEngine().engine}>
          <GithubPage />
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

describe('GithubPage', () => {
  it('connects, and shows the payload URL and the secret', async () => {
    vi.mocked(api).mockImplementation((async (method: string) =>
      method === 'get'
        ? { integration: null }
        : { integration, secret: 'whsec_shown-once', gitlabToken: 'gltok_shown-once' }) as never);
    const { user } = setup(ANA);
    await user.click(await screen.findByRole('button', { name: 'Connect GitHub' }));
    expect((screen.getByRole('textbox', { name: 'Payload URL' }) as HTMLInputElement).value).toBe(
      integration.webhookUrl,
    );
    expect((screen.getByRole('textbox', { name: 'Secret' }) as HTMLInputElement).value).toBe('whsec_shown-once');
    expect((screen.getByRole('textbox', { name: 'GitLab URL' }) as HTMLInputElement).value).toBe(
      integration.gitlabWebhookUrl,
    );
    expect((screen.getByRole('textbox', { name: 'GitLab secret token' }) as HTMLInputElement).value).toBe(
      'gltok_shown-once',
    );
    expect(screen.getByRole('switch', { name: 'Link commits' })).toBeTruthy();
  });

  it('says when deliveries are refused because the secret’s owner left', async () => {
    vi.mocked(api).mockResolvedValue({ integration: { ...integration, paused: true } } as never);
    setup(ANA);
    expect((await screen.findByRole('alert')).textContent).toContain('Rotate the secret');
  });

  it('keeps the secret on screen when checking again fails', async () => {
    let reads = 0;
    vi.mocked(api).mockImplementation((async (method: string) => {
      if (method === 'post') return { integration, secret: 'whsec_shown-once', gitlabToken: 'gltok_shown-once' };
      reads += 1;
      if (reads > 1) throw new Error('unreachable');
      return { integration: null };
    }) as never);
    const { user } = setup(ANA);
    await user.click(await screen.findByRole('button', { name: 'Connect GitHub' }));
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect((screen.getByRole('textbox', { name: 'Secret' }) as HTMLInputElement).value).toBe('whsec_shown-once');
  });

  it('previews the branch format and refuses one without the ID', async () => {
    vi.mocked(api).mockResolvedValue({ integration } as never);
    const { user } = setup(ANA);
    const field = screen.getByRole('textbox', { name: 'Branch name format' });
    expect(screen.getByText('kim-doe/web-42-filter-chips')).toBeTruthy();
    await user.clear(field);
    await user.type(field, '{{title}');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Must contain {key}')).toBeTruthy();
    expect(vi.mocked(api).mock.calls.map(([method]) => method)).toEqual(['get']);
  });

  it('is not there for a member', () => {
    setup(BEN);
    expect(screen.queryByRole('button', { name: 'Connect GitHub' })).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });
});
