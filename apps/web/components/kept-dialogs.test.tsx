// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepForm, readKeptForm } from '../lib/kept-forms';
import { KeptDialogs } from './kept-dialogs';

const owner = { userId: 'ana', workspaceId: 'acme' };
const load = vi.hoisted(() => vi.fn<() => Promise<void>>());

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../lib/store', () => ({ useStoreStatus: () => 'ready', useTeams: () => [] }));
vi.mock('../lib/sync/provider', () => ({
  useCanEdit: () => true,
  useSyncIdentity: () => owner,
  useSyncStatus: () => ({ hasCopy: true }),
}));
vi.mock('./lazy-create-dialogs', () => ({
  LazyCreateProjectDialog: () => null,
  LazyCreateTeamDialog: ({ restored }: { restored: { name: string } }) => <p>{restored.name}</p>,
  loadCreateProjectDialog: load,
  loadCreateTeamDialog: load,
}));

afterEach(cleanup);

describe('KeptDialogs', () => {
  it('keeps the form while its dialog cannot be fetched, and opens it when the connection returns', async () => {
    keepForm(owner, 'team', { name: 'Design', prefix: 'DES', prefixEdited: false });
    load.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    const view = render(<KeptDialogs workspace="acme" />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    expect(readKeptForm(owner, 'team')).not.toBeNull();
    expect(view.queryByText('Design')).toBeNull();

    window.dispatchEvent(new Event('online'));
    await view.findByText('Design');
    expect(readKeptForm(owner, 'team')).toBeNull();
  });
});
