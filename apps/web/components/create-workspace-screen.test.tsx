// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../lib/api/error';
import { CreateWorkspaceScreen } from './create-workspace-screen';

const me = (canCreateWorkspace: boolean) => async () => ({
  user: { id: 'u', email: 'ana@example.com', name: null },
  workspace: null,
  workspaces: [],
  canCreateWorkspace,
});

describe('CreateWorkspaceScreen (#716)', () => {
  afterEach(cleanup);

  it('creates a workspace and opens it', async () => {
    const user = userEvent.setup();
    const navigate = vi.fn();
    const create = vi.fn(async () => ({ kind: 'created' as const, to: '/globex/project/GLO' }));
    render(<CreateWorkspaceScreen load={me(true)} navigate={navigate} create={create} />);
    await user.type(await screen.findByRole('textbox'), 'Globex');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(create).toHaveBeenCalled());
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/globex/project/GLO'));
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe('/');
  });

  it('sends someone who may not create one to the start page, showing no form', async () => {
    const navigate = vi.fn();
    render(<CreateWorkspaceScreen load={me(false)} navigate={navigate} />);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/'));
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('says when the server cannot be reached', async () => {
    const load = async () => {
      throw new ApiRequestError('Network error', { code: 'network_error', status: 0 });
    };
    render(<CreateWorkspaceScreen load={load} navigate={vi.fn()} />);
    expect((await screen.findByRole('alert')).textContent).toContain('needs a connection');
  });
});
