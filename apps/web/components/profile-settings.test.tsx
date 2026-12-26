// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rows } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarRows, sidebarStore } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { MutationOutcome, SyncEngine } from '../lib/sync/engine';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { SyncStatusTracker } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { ProfileSettings } from './profile-settings';

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/settings/profile',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
const { toast } = await import('../lib/toast');

const WORKSPACE = sidebarRows.workspace[0]?.id as string;
const applied: MutationOutcome = { status: 'applied', result: {} };
const rejected = (code: string) => ({ status: 'rejected', code, message: code }) as unknown as MutationOutcome;

type Setup = { userId?: string; store?: Store; online?: boolean; answer?: MutationOutcome };

function setup({ userId = BEN, store = sidebarStore(), online = true, answer = applied }: Setup = {}) {
  const tracker = new SyncStatusTracker({ online, hasCopy: true, catchingUp: false });
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve(answer) }));
  const pull = vi.fn(async () => {});
  const engine = {
    mutate,
    pull,
    getStatus: () => tracker.get(),
    subscribeStatus: (listener: () => void) => tracker.subscribe(listener),
  } as unknown as SyncEngine;
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine}>
          <ProfileSettings />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, store, mutate, pull };
}

/** A person as sign-in makes them: no name yet. */
const nameless = () => sidebarStore({ user: [rows.user(ANA, 'Ana'), { ...rows.user(BEN, 'Ben'), name: null }] });

const nameField = () => screen.getByRole('textbox', { name: 'Display name' }) as HTMLInputElement;
const save = () => screen.getByRole('button', { name: /^Sav/ });

describe('ProfileSettings', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows any member their own name, and says it replaces the email address', () => {
    setup();
    expect(screen.getByRole('heading', { level: 1, name: 'Profile' })).toBeDefined();
    expect(nameField().value).toBe('Ben');
    expect(screen.getByText(/instead of your email address, ben@example\.com/)).toBeDefined();
  });

  it('starts empty for a person with no name, then saves the typed one trimmed', async () => {
    const { user, mutate } = setup({ store: nameless() });
    expect(nameField().value).toBe('');
    expect(save().getAttribute('aria-disabled')).toBe('true');
    await user.type(nameField(), '  Ben Ng {Enter}');
    expect(mutate).toHaveBeenCalledExactlyOnceWith('user.set_name', { name: 'Ben Ng' });
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Name saved'));
    expect(nameField().value).toBe('Ben Ng');
  });

  it('follows the name a pull brings', () => {
    const { store } = setup();
    act(() => store.batch((tx) => tx.putConfirmed('user', { ...rows.user(BEN, 'Ben'), name: 'Benjamin' })));
    expect(nameField().value).toBe('Benjamin');
  });

  it('asks for a name instead of sending an empty one', async () => {
    const { user, mutate } = setup();
    await user.clear(nameField());
    await user.type(nameField(), '{Enter}');
    expect(screen.getByText('Enter your name.')).toBeDefined();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('keeps what was typed and says so when the server does not save it', async () => {
    const { user } = setup({ answer: rejected('not_found') });
    await user.type(nameField(), ' Ng{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save your name. Try again.");
    expect(nameField().value).toBe('Ben Ng');
    expect(toast).not.toHaveBeenCalled();
  });

  it('needs a connection', async () => {
    const { user, mutate } = setup({ online: false });
    await user.type(nameField(), ' Ng{Enter}');
    expect(save().getAttribute('aria-disabled')).toBe('true');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('is Not found for someone with no current membership', () => {
    setup({ userId: '0193f000-0000-7000-8000-0000000000ff' });
    expect(screen.getByRole('main').textContent).toContain('Not found');
  });

  it('shows the address and the role the workspace knows the person by', () => {
    setup();
    const membership = screen.getByRole('region', { name: 'Your membership' });
    expect(membership.textContent).toContain('ben@example.com');
    expect(membership.textContent).toContain('Member');
  });

  it('keeps the only owner from leaving, and says why (#700)', async () => {
    const { user, mutate } = setup({ userId: ANA });
    const leave = screen.getByRole('button', { name: 'Leave workspace…' });
    expect(leave.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('A workspace needs at least one owner')).toBeDefined();
    await user.click(leave);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('asks before leaving, then sends workspace.leave (#700)', async () => {
    const { user, mutate, pull } = setup();
    await user.click(screen.getByRole('button', { name: 'Leave workspace…' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave Acme?' });
    expect(mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Leave workspace' }));
    expect(mutate).toHaveBeenCalledWith('workspace.leave', {});
    await waitFor(() => expect(pull).toHaveBeenCalled());
  });

  it('waits while the local copy is loading', () => {
    setup({ store: new Store() });
    expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).not.toBeNull();
  });
});
