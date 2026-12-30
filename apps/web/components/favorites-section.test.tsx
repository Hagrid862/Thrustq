// @vitest-environment jsdom
/** Favorites in the sidebar and the star of a page (#699). */
import { Sidebar, SidebarNav } from '@lurtia/lurt';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { KEYS, LOGIN, listStore } from '../lib/store/list-fixture';
import { BEN, sidebarRows } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { FavoriteButton } from './favorite-button';
import { FavoritesSection } from './favorites-section';
import { fakeEngine } from './issue-picker-testing';
import { currentItem } from './sidebar-item';

vi.mock('next/navigation', () => ({ usePathname: () => '/acme/issue/WEB-1' }));

const WORKSPACE = sidebarRows.workspace[0]?.id as string;
const favorite = (n: number, targetId: string, kind: 'issue' | 'project' = 'issue') => ({
  ...rows.favorite(id(`f${n}`), targetId, { kind, position: n }),
  user_id: BEN,
});

function setup(
  node: React.ReactNode,
  favorites = [favorite(1, LOGIN), favorite(2, WEB, 'project'), favorite(3, KEYS)],
) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  render(
    <StoreProvider store={listStore({ favorite: favorites })}>
      <SyncIdentityProvider value={{ userId: BEN, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={fake.engine}>
          <Sidebar value={currentItem}>
            <SidebarNav>{node}</SidebarNav>
          </Sidebar>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate };
}

const links = () => screen.getAllByRole('link').map((link) => link.textContent);
const pick = async (user: ReturnType<typeof userEvent.setup>, of: string, item: string) => {
  await user.click(screen.getByRole('button', { name: `Options of the favorite ${of}` }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
};

describe('FavoritesSection', () => {
  afterEach(cleanup);

  it('is not there without a favorite', () => {
    setup(<FavoritesSection workspace="acme" />, []);
    expect(screen.queryByRole('list', { name: 'Favorites' })).toBeNull();
  });

  it('lists them in order, the open page selected', () => {
    setup(<FavoritesSection workspace="acme" />);
    const section = screen.getByRole('list', { name: 'Favorites' });
    expect(links()).toEqual(['Fix the login, WEB-1', 'Triage', 'Rotate keys, SEC-1']);
    expect(within(section).getByRole('link', { current: 'page' }).textContent).toBe('Fix the login, WEB-1');
  });

  it('moves one up and down and takes one out from its menu', async () => {
    const { user, mutate } = setup(<FavoritesSection workspace="acme" />);
    await pick(user, 'Triage', 'Move up');
    expect(mutate).toHaveBeenLastCalledWith('favorite.move', {
      kind: 'project',
      target_id: WEB,
      before_target_id: LOGIN,
    });
    await pick(user, 'Fix the login', 'Move down');
    expect(mutate).toHaveBeenLastCalledWith('favorite.move', {
      kind: 'issue',
      target_id: LOGIN,
      before_target_id: KEYS,
    });
    await pick(user, 'Rotate keys', 'Remove from favorites');
    expect(mutate).toHaveBeenLastCalledWith('favorite.remove', { kind: 'issue', target_id: KEYS });
  });

  it('moves a row that is dragged onto another', () => {
    const { mutate } = setup(<FavoritesSection workspace="acme" />);
    const items = screen.getAllByRole('link');
    const dataTransfer = { effectAllowed: 'none' };
    fireEvent.dragStart(items[0] as HTMLElement, { dataTransfer });
    fireEvent.drop(items[2] as HTMLElement, { dataTransfer });
    expect(mutate).toHaveBeenLastCalledWith('favorite.move', {
      kind: 'issue',
      target_id: LOGIN,
      before_target_id: null,
    });
  });
});

describe('FavoriteButton', () => {
  afterEach(cleanup);

  it('adds a page that is no favorite, and takes out one that is', async () => {
    const added = setup(<FavoriteButton kind="issue" targetId={id('d99')} />);
    await added.user.click(screen.getByRole('button', { name: 'Add to favorites' }));
    expect(added.mutate).toHaveBeenCalledWith('favorite.add', { kind: 'issue', target_id: id('d99') });
    cleanup();
    const removed = setup(<FavoriteButton kind="issue" targetId={LOGIN} />);
    await removed.user.click(screen.getByRole('button', { name: 'Remove from favorites' }));
    expect(removed.mutate).toHaveBeenCalledWith('favorite.remove', { kind: 'issue', target_id: LOGIN });
  });

  it('stays while changes can’t be made, so the header does not move', () => {
    render(
      <StoreProvider store={listStore({ favorite: [] })}>
        <SyncIdentityProvider value={{ userId: BEN, workspaceId: WORKSPACE }}>
          <FavoriteButton kind="issue" targetId={LOGIN} />
        </SyncIdentityProvider>
      </StoreProvider>,
    );
    expect(screen.getByRole('button', { name: 'Add to favorites' }).getAttribute('aria-disabled')).toBe('true');
  });
});
