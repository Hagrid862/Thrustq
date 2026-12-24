// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { OLD, sidebarStore } from '../lib/store/sidebar-fixture';
import { SentryConnection } from './sentry-connection';

vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const integration = {
  id: '0193f500-0000-7000-8000-000000000001',
  webhookUrl: 'https://app.thrustq.test/api/integrations/sentry/0193f500-0000-7000-8000-000000000001/webhook',
  projectId: WEB,
  hasSecret: true,
  lastDeliveryAt: null,
  paused: false,
  createdAt: '2026-12-01T00:00:00.000Z',
};

function setup() {
  const user = userEvent.setup();
  render(
    <StoreProvider store={sidebarStore()}>
      <SentryConnection />
    </StoreProvider>,
  );
  return { user };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SentryConnection', () => {
  it('connects a project with the client secret, then shows the webhook URL and no secret', async () => {
    vi.mocked(api).mockImplementation((async (method: string) =>
      method === 'get' ? { integration: null } : { integration }) as never);
    const { user } = setup();
    await user.type(await screen.findByLabelText('Client secret'), 'sentry-secret-1');
    await user.click(screen.getByRole('button', { name: 'Connect Sentry' }));
    await waitFor(() =>
      expect((screen.getByRole('textbox', { name: 'Sentry webhook URL' }) as HTMLInputElement).value).toBe(
        integration.webhookUrl,
      ),
    );
    const sent = vi.mocked(api).mock.calls.find(([method]) => method === 'put')?.[2];
    expect(sent).toMatchObject({ body: { clientSecret: 'sentry-secret-1', projectId: expect.any(String) } });
    expect((screen.getByLabelText('Client secret') as HTMLInputElement).value).toBe('');
  });

  it('keeps the stored secret when the field is left empty, and says when it is paused', async () => {
    vi.mocked(api).mockResolvedValue({ integration: { ...integration, paused: true } } as never);
    const { user } = setup();
    expect((await screen.findByRole('alert')).textContent).toContain('Enter a new one');
    await user.click(screen.getByRole('button', { name: 'Save Sentry settings' }));
    await waitFor(() => expect(vi.mocked(api).mock.calls.some(([method]) => method === 'put')).toBe(true));
    expect(vi.mocked(api).mock.calls.find(([method]) => method === 'put')?.[2]).not.toHaveProperty('body.clientSecret');
  });

  it('says so when the chosen project is archived, and shows no other one as chosen', async () => {
    vi.mocked(api).mockResolvedValue({ integration: { ...integration, projectId: OLD } } as never);
    const { user } = setup();
    expect((await screen.findByRole('alert')).textContent).toContain('no issues are made');
    expect((screen.getByRole('combobox', { name: 'Make issues in' }) as HTMLSelectElement).value).toBe('');
    await user.click(screen.getByRole('button', { name: 'Save Sentry settings' }));
    expect(vi.mocked(api).mock.calls.some(([method]) => method === 'put')).toBe(false);
  });
});
