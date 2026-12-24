// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../lib/api/error';
import type { InviteScope } from '../lib/invitation/invite';
import { ANA, BEN, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { sidebarRows, sidebarStore, TEAM } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import { toast } from '../lib/toast';
import { InviteDialog } from './invite-dialog';

const api = vi.hoisted(() => vi.fn());
vi.mock('../lib/api/client', () => ({ api }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));

const WORKSPACE = sidebarRows.workspace[0]?.id as string;
const online: SyncStatus = { state: 'idle', pending: 0, stopped: null, hasCopy: true };
const offline: SyncStatus = { state: 'offline', pending: 0, stopped: null, hasCopy: true };

const workspace: InviteScope = { kind: 'workspace' };
const team: InviteScope = { kind: 'team', teamId: TEAM, teamName: 'Web' };
const project: InviteScope = {
  kind: 'project',
  projectId: WEB,
  projectName: 'Web Triage',
  teamId: TEAM,
  teamName: 'Web',
};

const invitation = (email: string | null = 'ana@example.test') => ({
  id: 'i1',
  kind: email ? 'email' : 'link',
  email,
  role: 'member',
  teamId: null,
  projectId: null,
  invitedById: ANA,
  expiresAt: '2026-12-19T12:00:00.000Z',
  createdAt: '2026-12-12T12:00:00.000Z',
});

const result = (email: string, status: string, inOtherWorkspace = false) => ({
  email,
  status,
  invitation: status === 'invited' || status === 'resent' ? invitation(email) : null,
  inOtherWorkspace,
});

function setup({ scope = workspace, status = online }: { scope?: InviteScope; status?: SyncStatus } = {}) {
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve({ status: 'applied', result: {} }) }));
  const engine = { mutate, getStatus: () => status, subscribeStatus: () => () => {} };
  const onOpenChange = vi.fn();
  const user = userEvent.setup();
  render(
    <StoreProvider store={sidebarStore()}>
      <SyncEngineProvider value={engine as never}>
        <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
          <InviteDialog open onOpenChange={onOpenChange} scope={scope} />
        </SyncIdentityProvider>
      </SyncEngineProvider>
    </StoreProvider>,
  );
  return { user, mutate, onOpenChange };
}

const dialog = () => screen.getByRole('dialog');
const emails = () => screen.getByRole('textbox', { name: 'Email addresses' }) as HTMLTextAreaElement;
const send = () => screen.getByRole('button', { name: /^Send|^Sending/ });
const copy = () => screen.getByRole('button', { name: 'Copy invitation link' });

/** After `setup()`: `userEvent.setup()` installs a clipboard of its own, which this replaces. */
function clipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

describe('InviteDialog', () => {
  afterEach(() => {
    cleanup();
    api.mockReset();
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });

  it('is a modal dialog with the addresses focused, Cancel before Send, and the link beside them', () => {
    setup();
    expect(dialog().getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(emails());
    expect(
      within(dialog())
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Copy invitation link', 'Cancel', 'Send invitation']);
  });

  describe('the scope explanation', () => {
    it.each([
      [
        workspace,
        'Invite people to Acme',
        'They join Acme and see only its public teams until you add them to a team.',
      ],
      [team, 'Invite people to Web', 'They join Acme and Web, and see the team’s public projects.'],
      [
        project,
        'Invite people to Web Triage',
        'They join Acme, Web and Web Triage. They see Web Triage and the team’s public projects.',
      ],
    ])('says what joining means for %j', (scope, title, body) => {
      setup({ scope });
      expect(screen.getByRole('dialog', { name: title })).toBeDefined();
      expect(dialog().getAttribute('aria-describedby')).toBeTruthy();
      expect(screen.getByText(new RegExp(body))).toBeDefined();
      expect(screen.getByText(/Invitations expire after 7 days\. A link works once\./)).toBeDefined();
    });
  });

  describe('sending addresses', () => {
    it('keeps Send disabled until there is an address, and counts them', async () => {
      const { user } = setup();
      expect(send().getAttribute('aria-disabled')).toBe('true');
      await user.type(emails(), 'a@example.test');
      expect(send().getAttribute('aria-disabled')).toBeNull();
      await user.type(emails(), ', b@example.test');
      expect(send().textContent).toBe('Send 2 invitations');
    });

    it('sends every address for the scope, tells the owner and closes', async () => {
      api.mockResolvedValue({ results: [result('a@example.test', 'invited'), result('b@example.test', 'resent')] });
      const { user, onOpenChange } = setup({ scope: team });
      await user.type(emails(), 'a@example.test, b@example.test');
      await user.click(send());
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(api).toHaveBeenCalledWith('post', '/api/invitations', {
        body: { emails: ['a@example.test', 'b@example.test'], teamId: TEAM, role: 'member' },
      });
      expect(toast).toHaveBeenCalledWith('2 invitations sent');
    });

    it('sends for a project with the project only, and names one address in the toast', async () => {
      api.mockResolvedValue({ results: [result('a@example.test', 'invited')] });
      const { user } = setup({ scope: project });
      await user.type(emails(), 'a@example.test');
      await user.click(send());
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Invitation sent to a@example.test'));
      expect(api).toHaveBeenCalledWith('post', '/api/invitations', {
        body: { emails: ['a@example.test'], projectId: WEB, role: 'member' },
      });
    });

    it('sends with the keyboard alone: type, Tab to the buttons, Enter', async () => {
      api.mockResolvedValue({ results: [result('a@example.test', 'invited')] });
      const { user, onOpenChange } = setup();
      await user.keyboard('a@example.test');
      await user.tab();
      // The role: one tab stop, on the chosen one.
      expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Member' }));
      await user.tab();
      expect(document.activeElement).toBe(copy());
      await user.tab();
      await user.tab();
      expect(document.activeElement).toBe(send());
      await user.keyboard('{Enter}');
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    });

    it('lets the rest of the list send: the ones that failed stay, each with its reason', async () => {
      api.mockResolvedValue({
        results: [
          result('a@example.test', 'invited'),
          result('nope', 'invalid_email'),
          result('b@example.test', 'already_in_scope'),
        ],
      });
      const { user, onOpenChange } = setup({ scope: team });
      await user.type(emails(), 'a@example.test nope b@example.test');
      await user.click(send());
      await waitFor(() => expect(emails().value).toBe('nope\nb@example.test'));
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledWith('Invitation sent to a@example.test');
      expect(screen.getByText('nope: Invalid email')).toBeDefined();
      expect(screen.getByText('b@example.test: Already in this team')).toBeDefined();
      expect(emails().getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(emails());
      await user.type(emails(), 'x');
      expect(emails().getAttribute('aria-invalid')).toBeNull();
    });

    it('keeps the dialog open to tell an address is in another workspace, though the invitation went out', async () => {
      api.mockResolvedValue({ results: [result('a@example.test', 'invited', true)] });
      const { user, onOpenChange } = setup();
      await user.type(emails(), 'a@example.test');
      await user.click(send());
      expect(await screen.findByRole('status')).toHaveProperty(
        'textContent',
        'a@example.test is in another workspace and can’t join until they leave it.',
      );
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledWith('Invitation sent to a@example.test');
      expect(emails().value).toBe('');
    });

    it('adds a member of the workspace to the team directly, with no invitation', async () => {
      api.mockResolvedValue({ results: [result('Ben@Example.com', 'in_workspace')] });
      const { user, mutate, onOpenChange } = setup({ scope: team });
      await user.type(emails(), 'ben@example.com');
      await user.click(send());
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(mutate).toHaveBeenCalledWith('team_member.add', { team_id: TEAM, user_id: BEN });
      expect(toast).toHaveBeenCalledWith('Invitation sent to Ben@Example.com');
    });

    it('adds a member to the project directly', async () => {
      api.mockResolvedValue({ results: [result('ben@example.com', 'in_workspace')] });
      const { user, mutate } = setup({ scope: project });
      await user.type(emails(), 'ben@example.com');
      await user.click(send());
      await waitFor(() => expect(mutate).toHaveBeenCalledWith('project_member.add', { project_id: WEB, user_id: BEN }));
    });

    it('says so when that addition did not happen', async () => {
      api.mockResolvedValue({ results: [result('stranger@example.com', 'in_workspace')] });
      const { user, onOpenChange } = setup({ scope: team });
      await user.type(emails(), 'stranger@example.com');
      await user.click(send());
      expect(await screen.findByText('stranger@example.com: couldn’t add them to the team. Try again.')).toBeDefined();
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it.each([
      [
        new ApiRequestError('slow down', { code: 'rate_limited', status: 429, retryAfterSeconds: 120 }),
        /Too many invitations .* in 2 minutes\./,
      ],
      [new ApiRequestError('no', { code: 'forbidden', status: 403 }), /Only owners and admins can invite people\./],
      [
        new ApiRequestError('no', { code: 'internal_error', status: 500 }),
        /Couldn’t send the invitations\. Try again\./,
      ],
    ])('keeps what was typed and says why nothing went out', async (error, text) => {
      api.mockRejectedValue(error);
      const { user, onOpenChange } = setup();
      await user.type(emails(), 'a@example.test');
      await user.click(send());
      expect(await screen.findByText(text)).toBeDefined();
      expect(emails().value).toBe('a@example.test');
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
    });

    it('refuses more than 50 addresses before asking', async () => {
      const { user } = setup();
      await user.click(emails());
      await user.paste(Array.from({ length: 51 }, (_, index) => `p${index}@example.test`).join(' '));
      await user.click(send());
      expect(screen.getByText('Invite up to 50 people at a time.')).toBeDefined();
      expect(api).not.toHaveBeenCalled();
    });

    it('is busy while the request runs: both buttons inert, Esc waits', async () => {
      let answer: (value: unknown) => void = () => {};
      api.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const { user, onOpenChange } = setup();
      await user.type(emails(), 'a@example.test');
      await user.click(send());
      expect(send().textContent).toBe('Sending…');
      expect(send().getAttribute('aria-busy')).toBe('true');
      expect(screen.getByRole('button', { name: 'Cancel' }).getAttribute('aria-disabled')).toBe('true');
      await user.keyboard('{Escape}');
      await user.click(send());
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(api).toHaveBeenCalledOnce();
      await act(async () => answer({ results: [result('a@example.test', 'invited')] }));
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    });

    it('closes on Cancel and Esc without sending', async () => {
      const { user, onOpenChange } = setup();
      await user.type(emails(), 'a@example.test');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      await user.keyboard('{Escape}');
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(api).not.toHaveBeenCalled();
    });
  });

  describe('copying a link', () => {
    it('makes a link for the scope, copies it and says so', async () => {
      const writeText = vi.fn(async () => {});
      api.mockResolvedValue({ invitation: invitation(null), link: 'https://thrustq.test/invite#token=abc' });
      const { user, onOpenChange } = setup({ scope: team });
      clipboard(writeText);
      await user.click(copy());
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Invitation link copied'));
      expect(api).toHaveBeenCalledWith('post', '/api/invitations/link', { body: { teamId: TEAM } });
      expect(writeText).toHaveBeenCalledWith('https://thrustq.test/invite#token=abc');
      expect(screen.queryByRole('textbox', { name: 'Invitation link' })).toBeNull();
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it('shows the link to copy by hand when the browser blocks the clipboard', async () => {
      api.mockResolvedValue({ invitation: invitation(null), link: 'https://thrustq.test/invite#token=abc' });
      const { user } = setup();
      clipboard(async () => {
        throw new DOMException('blocked', 'NotAllowedError');
      });
      await user.click(copy());
      const field = (await screen.findByRole('textbox', { name: 'Invitation link' })) as HTMLInputElement;
      expect(field.value).toBe('https://thrustq.test/invite#token=abc');
      expect(field.readOnly).toBe(true);
      expect(screen.getByText(/Your browser blocked copying\. Copy this link now/)).toBeDefined();
      expect(toast).not.toHaveBeenCalledWith('Invitation link copied');
    });

    it('shows it too when the browser has no clipboard at all', async () => {
      api.mockResolvedValue({ invitation: invitation(null), link: 'https://thrustq.test/invite#token=abc' });
      const { user } = setup();
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      await user.click(copy());
      expect(await screen.findByRole('textbox', { name: 'Invitation link' })).toBeDefined();
    });

    it('says why there is no link when the API refuses, and copies nothing', async () => {
      const writeText = vi.fn(async () => {});
      api.mockRejectedValue(new ApiRequestError('no', { code: 'rate_limited', status: 429 }));
      const { user } = setup();
      clipboard(writeText);
      await user.click(copy());
      expect(await screen.findByText(/Too many invitations from this workspace/)).toBeDefined();
      expect(writeText).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
    });
  });

  describe('without a connection', () => {
    it('disables sending and copying with the message, and sends nothing', async () => {
      const { user } = setup({ status: offline });
      await user.type(emails(), 'a@example.test');
      expect(send().getAttribute('aria-disabled')).toBe('true');
      expect(copy().getAttribute('aria-disabled')).toBe('true');
      expect(screen.getByText('Needs a connection')).toBeDefined();
      expect(send().getAttribute('aria-describedby')).toBe(screen.getByText('Needs a connection').id);
      await user.click(send());
      await user.click(copy());
      expect(api).not.toHaveBeenCalled();
    });

    it('keeps both buttons focusable, so the reason is reachable by keyboard', () => {
      setup({ status: offline });
      expect((send() as HTMLButtonElement).disabled).toBe(false);
      expect((copy() as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it('invites an owner by email only: the link is off while Owner is chosen (#700)', async () => {
    const { user } = setup();
    api.mockResolvedValue({ results: [result('a@example.test', 'invited')] });
    await user.click(screen.getByRole('radio', { name: 'Owner' }));
    expect(dialog().textContent).not.toContain('see nothing');
    expect(dialog().textContent).toContain('They join Acme as an owner and can see and change everything in it.');
    expect(dialog().textContent).toContain('Owners can see and change everything, members and settings included.');
    expect(copy().getAttribute('aria-disabled')).toBe('true');
    expect(dialog().textContent).toContain('A link always invites a member.');
    await user.click(copy());
    expect(api).not.toHaveBeenCalled();
    await user.type(emails(), 'a@example.test');
    await user.click(send());
    expect(api).toHaveBeenCalledWith('post', '/api/invitations', {
      body: { emails: ['a@example.test'], role: 'owner' },
    });
  });
});

describe('InviteDialog, roles (#715)', () => {
  afterEach(() => {
    cleanup();
    api.mockReset();
  });

  const roles = () => screen.getAllByRole('radio').map((radio) => radio.closest('label')?.textContent);

  it('offers an owner every role', () => {
    setup();
    expect(roles()).toEqual(['Member', 'Admin', 'Guest', 'Owner']);
  });

  it('invites a guest only from a team or a project', async () => {
    const { user } = setup();
    await user.type(emails(), 'a@example.test');
    await user.click(screen.getByRole('radio', { name: 'Guest' }));
    expect(dialog().textContent).toContain('A guest is invited to a team');
    expect(send().getAttribute('aria-disabled')).toBe('true');
    await user.click(send());
    expect(api).not.toHaveBeenCalled();
  });

  it('sends a guest invitation for the team of the page', async () => {
    const { user } = setup({ scope: team });
    api.mockResolvedValue({ results: [result('a@example.test', 'invited')] });
    await user.click(screen.getByRole('radio', { name: 'Guest' }));
    await user.type(emails(), 'a@example.test');
    await user.click(send());
    expect(api).toHaveBeenCalledWith('post', '/api/invitations', {
      body: { emails: ['a@example.test'], teamId: TEAM, role: 'guest' },
    });
  });
});
