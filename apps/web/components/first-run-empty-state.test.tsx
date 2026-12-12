// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { id } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarStore } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { CreateIssueProvider } from './create-issue-provider';
import { FirstRunEmptyState } from './first-run-empty-state';
import { fakeEngine } from './issue-picker-testing';

vi.mock('next/navigation', () => ({
  // The Triage project the person just landed on after creating the workspace.
  usePathname: () => '/acme/project/WEB',
  useRouter: () => ({ push: vi.fn() }),
}));

describe('FirstRunEmptyState', () => {
  afterEach(cleanup);

  it('opens the create issue form in the project the person is on', async () => {
    const user = userEvent.setup();
    render(
      <StoreProvider store={sidebarStore()}>
        <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
          <SyncEngineProvider value={fakeEngine().engine}>
            <CreateIssueProvider workspace="acme">
              <FirstRunEmptyState workspace="acme" prefix="WEB" />
            </CreateIssueProvider>
          </SyncEngineProvider>
        </SyncIdentityProvider>
      </StoreProvider>,
    );
    expect(screen.getByText('No issues yet.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Create issue' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Create issue' })).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Project: Triage' })).toBeTruthy();
  });

  it('has both hints for an owner, and only Create issue for anyone else', () => {
    const render_ = (userId: string) => {
      cleanup();
      render(
        <StoreProvider store={sidebarStore()}>
          <SyncIdentityProvider value={{ userId, workspaceId: id('1') }}>
            <SyncEngineProvider value={fakeEngine().engine}>
              <CreateIssueProvider workspace="acme">
                <FirstRunEmptyState workspace="acme" prefix="WEB" />
              </CreateIssueProvider>
            </SyncEngineProvider>
          </SyncIdentityProvider>
        </StoreProvider>,
      );
    };
    render_(ANA);
    expect(screen.getByRole('button', { name: 'Create project' })).toBeTruthy();
    render_(BEN);
    expect(screen.getByRole('button', { name: 'Create issue' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create project' })).toBeNull();
  });
});
