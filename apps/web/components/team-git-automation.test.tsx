// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_GIT_AUTOMATION } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { toast } from '../lib/toast';
import { TeamGitAutomation } from './team-git-automation';

vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
const connection = vi.hoisted(() => ({ online: true }));
vi.mock('../lib/sync/provider', () => ({ useConnectionGuard: () => connection }));
vi.mock('../lib/sync/use-needs-connection-text', () => ({ useNeedsConnectionText: () => 'Needs a connection' }));

const TEAM = '0193f500-0000-7000-8000-000000000001';
const stored = { ...DEFAULT_GIT_AUTOMATION, branchRules: [] };

beforeEach(() => {
  connection.online = true;
  vi.mocked(api).mockImplementation((async (method: string, _path: string, options?: { body?: unknown }) =>
    method === 'get' ? stored : options?.body) as never);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TeamGitAutomation', () => {
  it('keeps the focus in the settings when a branch rule goes', async () => {
    const user = userEvent.setup();
    render(<TeamGitAutomation teamId={TEAM} />);
    await user.click(await screen.findByRole('button', { name: 'Add branch rule' }));
    await user.click(screen.getByRole('button', { name: 'Add branch rule' }));
    await user.click(screen.getByRole('button', { name: 'Remove branch rule 1' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Branch of rule 1' })));
    await user.click(screen.getByRole('button', { name: 'Remove branch rule 1' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Pull request automations' })),
    );
  });

  it('says why nothing can be saved offline', async () => {
    const { rerender } = render(<TeamGitAutomation teamId={TEAM} />);
    await screen.findByRole('button', { name: 'Save automations' });
    connection.online = false;
    rerender(<TeamGitAutomation teamId={TEAM} />);
    expect(screen.getByText('Needs a connection')).toBeTruthy();
  });

  it('shows the team’s rules and saves a branch rule with them', async () => {
    const user = userEvent.setup();
    render(<TeamGitAutomation teamId={TEAM} />);
    expect(await screen.findByRole('button', { name: 'Opened or ready: In Progress' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Merged: Done' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add branch rule' }));
    await user.click(screen.getByRole('button', { name: 'Save automations' }));
    expect(screen.getByRole('alert').textContent).toContain('Give each branch rule a branch');

    await user.type(screen.getByRole('textbox', { name: 'Branch of rule 1' }), 'dev');
    await user.click(screen.getByRole('button', { name: 'Save automations' }));
    expect(api).toHaveBeenLastCalledWith('put', '/api/teams/{teamId}/git-automation', {
      path: { teamId: TEAM },
      body: { ...stored, branchRules: [{ pattern: 'dev', draft: null, open: null, review: null, merged: null }] },
    });
    expect(toast).toHaveBeenCalledWith('Automations saved');
  });

  it('asks nothing while offline, and says why', () => {
    connection.online = false;
    render(<TeamGitAutomation teamId={TEAM} />);
    expect(screen.getByText('Needs a connection')).toBeTruthy();
    expect(api).not.toHaveBeenCalled();
  });
});
