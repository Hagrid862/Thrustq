// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '../../../../../components/sidebar-provider';
import { StoreProvider } from '../../../../../lib/store/hooks';
import { ANA, BEN, sidebarRows, sidebarStore, TEAM } from '../../../../../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../../../../../lib/sync/provider';
import { setViewportWidth } from '../../../../../lib/testing/viewport';
import ProjectPage from './page';

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/project/WEB',
  useRouter: () => ({ push: navigation.push }),
}));

const online = { state: 'idle', pending: 0, stopped: null, hasCopy: true };

function fakeEngine() {
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve({ status: 'applied', result: {} }) }));
  return { mutate, getStatus: () => online, subscribeStatus: () => () => {} };
}

async function open(searchParams: Record<string, string>, userId = ANA, engine = fakeEngine()) {
  const page = await ProjectPage({
    params: Promise.resolve({ workspace: 'acme', prefix: 'WEB' }),
    searchParams: Promise.resolve(searchParams),
  });
  render(
    <StoreProvider store={sidebarStore()}>
      <SyncEngineProvider value={engine as never}>
        <SyncIdentityProvider value={{ userId, workspaceId: sidebarRows.workspace[0]?.id as string }}>
          <SidebarProvider initialCollapsed={false} initialWidth={null}>
            {page}
          </SidebarProvider>
        </SyncIdentityProvider>
      </SyncEngineProvider>
    </StoreProvider>,
  );
  return engine;
}

describe('the project page', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows the first-run empty state with both hints right after the workspace was created', async () => {
    await open({ 'first-run': '' });
    expect(screen.getByRole('heading', { level: 1, name: 'WEB' })).toBeTruthy();
    expect(screen.getByText('No issues yet.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create issue' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create project' })).toBeTruthy();
  });

  it('opens Create project with this project’s team, creates it and opens the new project', async () => {
    const engine = await open({ 'first-run': '' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Create project' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create project' });
    expect(within(dialog).getByRole('combobox', { name: 'Team' })).toHaveProperty('value', TEAM);
    await user.keyboard('Billing{Enter}');
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/acme/project/BIL'));
    expect(engine.mutate).toHaveBeenCalledWith('project.create', expect.objectContaining({ team_id: TEAM }));
  });

  it('has no Create project button for someone who is not an owner', async () => {
    await open({ 'first-run': '' }, BEN);
    expect(screen.getByText('No issues yet.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create project' })).toBeNull();
  });

  it('is the placeholder otherwise, until the list is built', async () => {
    await open({});
    expect(screen.queryByText('No issues yet.')).toBeNull();
  });
});
