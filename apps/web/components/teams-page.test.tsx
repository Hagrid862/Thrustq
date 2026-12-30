// @vitest-environment jsdom
/** The teams page of #715: who sees which team, joining, leaving and sub-teams. */

import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow, WorkspaceRole } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, OTHER_TEAM, sidebarRows, sidebarStore, TEAM } from '../lib/store/sidebar-fixture';
import type { MutationOutcome, SyncEngine } from '../lib/sync/engine';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { SyncStatusTracker } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { toast } from '../lib/toast';
import { AppShell } from './app-shell';
import { TeamsPage } from './teams-page';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/settings/teams',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push }),
}));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));

const WORKSPACE = sidebarRows.workspace[0]?.id as string;
const applied: MutationOutcome = { status: 'applied', result: {} };

const team = (teamId: string, extra: Partial<SyncRow<'team'>>) => ({
  ...(sidebarRows.team.find((row) => row.id === teamId) as SyncRow<'team'>),
  ...extra,
});

const store = ({ role = 'member', apps = {} }: { role?: WorkspaceRole; apps?: Partial<SyncRow<'team'>> } = {}) =>
  sidebarStore({
    workspace_member: sidebarRows.workspace_member.map((row) => (row.user_id === BEN ? { ...row, role } : row)),
    team: [team(TEAM, {}), team(OTHER_TEAM, { access: 'public', ...apps })],
  });

function setup({
  userId = BEN,
  data = store(),
  online = true,
  answer = applied,
}: {
  userId?: string;
  data?: ReturnType<typeof sidebarStore>;
  online?: boolean;
  answer?: MutationOutcome;
} = {}) {
  const tracker = new SyncStatusTracker({ online, hasCopy: true, catchingUp: false });
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve(answer) }));
  const engine = {
    mutate,
    getStatus: () => tracker.get(),
    subscribeStatus: (listener: () => void) => tracker.subscribe(listener),
  } as unknown as SyncEngine;
  setViewportWidth(1440);
  render(
    <StoreProvider store={data}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine}>
          <AppShell sidebar={null} sidebarMode="expanded" sidebarWidth={null}>
            <TeamsPage workspace="acme" />
          </AppShell>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user: userEvent.setup(), mutate };
}

const names = () =>
  within(screen.getByRole('list', { name: 'Teams' }))
    .getAllByRole('listitem')
    .map((item) => item.getAttribute('aria-label'));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TeamsPage', () => {
  it('lists a member their teams and the public ones, what each is about, and Join', async () => {
    const { user, mutate } = setup();
    expect(names()).toEqual(['Apps', 'Web']);
    expect(screen.queryByRole('button', { name: 'New team' })).toBeNull();
    // Not in Apps, and no one to manage it: nothing else to do there.
    expect(screen.queryByRole('button', { name: 'Actions for Apps' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Actions for Web' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['Leave team']);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Join Apps' }));
    expect(mutate).toHaveBeenCalledWith('team.join', { team_id: OTHER_TEAM });
    expect(toast).toHaveBeenCalledWith('You joined Apps.');
  });

  it('shows a guest only their own teams', () => {
    setup({ data: store({ role: 'guest' }) });
    expect(names()).toEqual(['Web']);
    expect(screen.queryByRole('button', { name: /^Join/ })).toBeNull();
  });

  it('asks before leaving, then sends team.leave', async () => {
    const { user, mutate } = setup();
    await user.click(screen.getByRole('button', { name: 'Actions for Web' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Leave team' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave Web?' });
    expect(dialog.textContent).toContain('You lose access to Web and its projects');
    expect(mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Leave Web' }));
    expect(mutate).toHaveBeenCalledWith('team.leave', { team_id: TEAM });
  });

  it('lists a sub-team under its parent', () => {
    setup({ data: store({ apps: { parent_id: TEAM } }) });
    expect(names()).toEqual(['Web', 'Apps']);
    expect(within(screen.getByRole('listitem', { name: 'Apps' })).getByText(', sub-team')).toBeDefined();
  });

  it('gives owners and admins New team and the settings of each team', async () => {
    const { user } = setup({ data: store({ role: 'admin' }) });
    expect(screen.getByRole('button', { name: 'New team' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Actions for Apps' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Team settings' }));
    expect(push).toHaveBeenCalledWith(`/acme/settings/teams/${OTHER_TEAM}`);
  });

  it('says why a join was not taken', async () => {
    const { user } = setup({ answer: { status: 'rejected', code: 'not_found', message: 'no' } as never });
    await user.click(screen.getByRole('button', { name: 'Join Apps' }));
    expect(toast).toHaveBeenCalledWith('This team no longer exists, or you can no longer see it.');
  });

  it('keeps Join off without a connection', async () => {
    const { user, mutate } = setup({ online: false });
    const join = screen.getByRole('button', { name: 'Join Apps' });
    expect(join.getAttribute('aria-disabled')).toBe('true');
    await user.click(join);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('lets an owner join a private team they are not in', () => {
    setup({ userId: ANA });
    expect(screen.getByRole('button', { name: 'Join Web' })).toBeDefined();
  });
});
