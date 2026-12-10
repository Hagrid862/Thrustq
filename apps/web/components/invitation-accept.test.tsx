// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InvitationDetails } from '@thrustq/shared';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AcceptOutcome, LookupOutcome, Visitor } from '../lib/invitation/accept';
import { readInvitationToken, rememberInvitationToken } from '../lib/invitation/pending';
import { InvitationAccept } from './invitation-accept';

const token = `${'a'.repeat(40)}-_b`;
const id = '0198f3a0-0000-7000-8000-000000000001';

const details: InvitationDetails = {
  kind: 'email',
  workspace: { id, name: 'Acme', slug: 'acme' },
  role: 'member',
  team: { id, name: 'Web' },
  project: { id, name: 'Web app', prefix: 'WEB' },
  invitedBy: { name: 'Ana Kowalska', email: 'ana@example.com' },
  emailHint: 'b***@example.com',
  expiresAt: '2026-12-17T10:00:00.000Z',
};

const signedOut: Visitor = { signedIn: false };
const newcomer: Visitor = { signedIn: true, email: 'ben@example.com', workspace: null };
const member: Visitor = { signedIn: true, email: 'ben@example.com', workspace: { name: 'Other', slug: 'other' } };

type Setup = {
  hash?: string;
  lookup?: LookupOutcome;
  visitor?: Visitor | undefined;
  accept?: AcceptOutcome | Promise<AcceptOutcome>;
};

function open({
  hash = `#token=${token}`,
  lookup = { kind: 'pending', invitation: details },
  visitor = newcomer,
  accept = { kind: 'accepted', workspaceSlug: 'acme', teamId: id },
}: Setup = {}) {
  window.history.replaceState({ kept: true }, '', `/invite${hash}`);
  const lookupMock = vi.fn(async () => lookup);
  const acceptMock = vi.fn(async () => accept);
  const whoami = vi.fn(async () => visitor);
  const navigate = vi.fn();
  const prepare = vi.fn(async () => 0);
  const perform = vi.fn(async () => {});
  render(
    <InvitationAccept
      lookup={lookupMock}
      accept={acceptMock}
      whoami={whoami}
      navigate={navigate}
      prepare={prepare}
      perform={perform}
    />,
  );
  return { lookup: lookupMock, accept: acceptMock, whoami, navigate, prepare, perform, user: userEvent.setup() };
}

const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });

describe('InvitationAccept', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(cleanup);

  describe('the link', () => {
    it('reads the token, takes it out of the address and the history entry, and keeps it for sign-in', async () => {
      const { lookup } = open();
      await heading('Join Acme');
      expect(lookup).toHaveBeenCalledExactlyOnceWith(token);
      expect(window.location.hash).toBe('');
      expect(window.location.pathname).toBe('/invite');
      expect(window.history.state).toEqual({ kept: true });
      expect(readInvitationToken()).toBe(token);
    });

    it('keeps the token when React runs the effect twice (StrictMode, as under `next dev`)', async () => {
      window.history.replaceState(null, '', `/invite#token=${token}`);
      const lookup = vi.fn(async (): Promise<LookupOutcome> => ({ kind: 'pending', invitation: details }));
      render(
        <StrictMode>
          <InvitationAccept lookup={lookup} whoami={async () => newcomer} />
        </StrictMode>,
      );
      await heading('Join Acme');
      expect(screen.queryByRole('heading', { name: "This link doesn't work" })).toBeNull();
      expect(lookup).toHaveBeenCalledWith(token);
    });

    it('uses the kept token when the page is opened without a fragment (back from sign-in), without renewing it', async () => {
      const day = 24 * 60 * 60 * 1000;
      rememberInvitationToken(token, Date.now() - 6 * day);
      const { lookup } = open({ hash: '' });
      await heading('Join Acme');
      expect(lookup).toHaveBeenCalledExactlyOnceWith(token);
      // Its clock kept running: two days later it is no longer read.
      expect(readInvitationToken(Date.now() + 2 * day)).toBeUndefined();
    });

    it('does not open an older kept invitation for a link that was cut off', async () => {
      rememberInvitationToken(token);
      const { lookup } = open({ hash: '#token=truncated' });
      await heading("This link doesn't work");
      expect(lookup).not.toHaveBeenCalled();
    });

    it('says the link does not work when there is no token, without asking the API', async () => {
      const { lookup } = open({ hash: '' });
      const title = await heading("This link doesn't work");
      await waitFor(() => expect(document.activeElement).toBe(title));
      expect(lookup).not.toHaveBeenCalled();
      expect(screen.getByRole('link', { name: 'Go to sign in' }).getAttribute('href')).toBe('/sign-in');
    });

    it('says the same for a token no invitation has, and forgets it', async () => {
      open({ lookup: { kind: 'unknown-link' } });
      await heading("This link doesn't work");
      expect(readInvitationToken()).toBeUndefined();
    });

    it('opens nothing and accepts nothing on load', async () => {
      const { accept, navigate } = open();
      await heading('Join Acme');
      expect(accept).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
    });
  });

  describe('valid', () => {
    it('shows who invited, the workspace, the role and the project in the details card', async () => {
      open();
      const title = await heading('Join Acme');
      await waitFor(() => expect(document.activeElement).toBe(title));
      expect(screen.getByText(/Ana Kowalska invited you to the Web app project in Acme/)).toBeTruthy();
      const card = screen.getByText('Invited by').closest('dl') as HTMLElement;
      const rows = Array.from(card.querySelectorAll('div')).map((row) => row.textContent);
      expect(rows).toEqual([
        'Invited byAna Kowalskaana@example.com',
        'WorkspaceAcme',
        'RoleMember',
        'ProjectWeb app (WEB)',
      ]);
    });

    it('shows a team and a workspace-only invitation with the right scope row', async () => {
      cleanup();
      open({ lookup: { kind: 'pending', invitation: { ...details, project: null } } });
      await heading('Join Acme');
      expect(screen.getByText('Team')).toBeTruthy();
      cleanup();
      open({ lookup: { kind: 'pending', invitation: { ...details, project: null, team: null } } });
      await heading('Join Acme');
      expect(screen.queryByText('Team')).toBeNull();
      expect(screen.queryByText('Project')).toBeNull();
    });

    it('accepts with the button and opens the invited project; the token is forgotten', async () => {
      const { accept, navigate, user } = open();
      await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
      expect(accept).toHaveBeenCalledExactlyOnceWith(token);
      await waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/acme/project/WEB'));
      expect(readInvitationToken()).toBeUndefined();
    });

    it('opens the team page for a team invitation and My issues for the workspace alone', async () => {
      const team = open({ lookup: { kind: 'pending', invitation: { ...details, project: null } } });
      await team.user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
      await waitFor(() => expect(team.navigate).toHaveBeenCalledWith(`/acme/team/${id}`));
      cleanup();
      const workspace = open({
        lookup: { kind: 'pending', invitation: { ...details, project: null, team: null } },
        accept: { kind: 'accepted', workspaceSlug: 'acme', teamId: null },
      });
      await workspace.user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
      await waitFor(() => expect(workspace.navigate).toHaveBeenCalledWith('/acme/my-issues'));
    });

    it('accepts once however often the button is pressed, and says it is joining', async () => {
      let resolve!: (outcome: AcceptOutcome) => void;
      const { accept, user } = open({
        accept: new Promise((done) => {
          resolve = done;
        }),
      });
      await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
      const busy = screen.getByRole('button', { name: 'Joining…' });
      expect(busy.getAttribute('aria-disabled')).toBe('true');
      await user.click(busy);
      expect(accept).toHaveBeenCalledOnce();
      resolve({ kind: 'accepted', workspaceSlug: 'acme', teamId: id });
    });

    it('can be operated with the keyboard alone: focus starts on the title, Tab reaches Accept, Enter and Space accept', async () => {
      const { accept, user, navigate } = open();
      const title = await heading('Join Acme');
      await waitFor(() => expect(document.activeElement).toBe(title));
      await user.tab();
      const button = screen.getByRole('button', { name: 'Accept invitation' });
      expect(document.activeElement).toBe(button);
      await user.keyboard('{Enter}');
      expect(accept).toHaveBeenCalledOnce();
      await waitFor(() => expect(navigate).toHaveBeenCalled());
      cleanup();
      const second = open();
      await heading('Join Acme');
      await second.user.tab();
      await second.user.keyboard(' ');
      expect(second.accept).toHaveBeenCalledOnce();
    });

    it('keeps the button and shows why when the answer is a failure; pressing again tries again', async () => {
      const { accept, user } = open();
      accept.mockResolvedValueOnce({ kind: 'offline' });
      await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
      expect((await screen.findByRole('alert')).textContent).toBe(
        "Can't reach Thrustq. Check your connection and try again.",
      );
      await user.click(screen.getByRole('button', { name: 'Accept invitation' }));
      expect(accept).toHaveBeenCalledTimes(2);
    });

    it('goes to sign-in, back to this page, when the session ended before Accept', async () => {
      const { navigate, user } = open({ accept: { kind: 'signed-out' } });
      await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
      await waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/sign-in?returnTo=%2Finvite'));
    });
  });

  describe('phones', () => {
    it('makes the buttons and links 44 px high below 1024 px, as the auth screens do', async () => {
      open();
      const accept = await screen.findByRole('button', { name: 'Accept invitation' });
      expect(accept.className).toContain('max-lg:h-44');
      expect(accept.className).toContain('w-full');
      cleanup();
      open({ visitor: signedOut });
      expect((await screen.findByRole('link', { name: 'Sign in to accept' })).className).toContain('max-lg:h-44');
    });
  });

  describe('signed out', () => {
    it('offers "Sign in to accept", a link to sign-in that returns here, and asks the API for nothing more', async () => {
      const { accept, user } = open({ visitor: signedOut });
      const link = await screen.findByRole('link', { name: 'Sign in to accept' });
      expect(link.getAttribute('href')).toBe('/sign-in?returnTo=%2Finvite');
      expect(screen.queryByRole('button', { name: 'Accept invitation' })).toBeNull();
      expect(screen.getByText(/Sign in with b\*\*\*@example\.com/)).toBeTruthy();
      await user.tab();
      expect(document.activeElement).toBe(link);
      expect(accept).not.toHaveBeenCalled();
      // The token stays for the sign-in request.
      expect(readInvitationToken()).toBe(token);
    });

    it('does not name an address for a link invitation', async () => {
      open({
        visitor: signedOut,
        lookup: { kind: 'pending', invitation: { ...details, kind: 'link', emailHint: null } },
      });
      await screen.findByRole('link', { name: 'Sign in to accept' });
      expect(screen.queryByText(/Sign in with/)).toBeNull();
    });
  });

  describe('wrong account', () => {
    const wrong: Setup = { lookup: { kind: 'wrong-account', invitation: details }, visitor: newcomer };

    it('says the invitation is for another address and who is signed in', async () => {
      open(wrong);
      const title = await heading('This invitation is for another account');
      await waitFor(() => expect(document.activeElement).toBe(title));
      expect(screen.getByText(/b\*\*\*@example\.com/)).toBeTruthy();
      expect(screen.getByText('ben@example.com')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Accept invitation' })).toBeNull();
    });

    it('signs out from the button, keyboard included, and returns to sign-in with the invitation kept', async () => {
      const { user, perform, prepare } = open(wrong);
      await heading('This invitation is for another account');
      await user.tab();
      const button = screen.getByRole('button', { name: 'Sign out and use the invited address' });
      expect(document.activeElement).toBe(button);
      await user.keyboard('{Enter}');
      await waitFor(() => expect(perform).toHaveBeenCalledOnce());
      expect(prepare).toHaveBeenCalledOnce();
      expect(readInvitationToken()).toBe(token);
    });

    it('asks first when signing out would lose unsent changes', async () => {
      const { user, perform, prepare } = open(wrong);
      prepare.mockResolvedValueOnce(2);
      await user.click(await screen.findByRole('button', { name: 'Sign out and use the invited address' }));
      expect(await screen.findByRole('alertdialog')).toBeTruthy();
      expect(perform).not.toHaveBeenCalled();
    });

    it('shows wrong account when Accept says so', async () => {
      const { user } = open({ accept: { kind: 'wrong-account' } });
      await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
      await heading('This invitation is for another account');
    });
  });

  describe('blocked by one workspace per person (D19)', () => {
    const blocked: Setup = { lookup: { kind: 'blocked', invitation: details }, visitor: member };

    it('says so and offers only "Go to My issues" in the person\'s own workspace', async () => {
      open(blocked);
      const title = await heading("You're already in a workspace");
      await waitFor(() => expect(document.activeElement).toBe(title));
      expect(screen.getByText(/one workspace per person/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Go to My issues' }).getAttribute('href')).toBe('/other/my-issues');
      expect(screen.queryByRole('button')).toBeNull();
      expect(readInvitationToken()).toBeUndefined();
    });

    it('shows blocked when Accept says so', async () => {
      const { user } = open({ accept: { kind: 'blocked' }, visitor: member });
      await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
      await heading("You're already in a workspace");
    });
  });

  describe('expired, revoked, used', () => {
    it.each([
      ['expired', /run out/],
      ['revoked', /withdrew/],
      ['used', /already used/],
    ] as const)('%s: says to ask the owner for a new invitation', async (kind, reason) => {
      open({ lookup: { kind }, visitor: newcomer });
      const title = await heading("This invitation can't be used");
      await waitFor(() => expect(document.activeElement).toBe(title));
      expect(screen.getByText(reason)).toBeTruthy();
      expect(screen.getByText(/Ask the owner for a new invitation/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Go to Thrustq' }).getAttribute('href')).toBe('/');
      expect(readInvitationToken()).toBeUndefined();
    });

    it('offers sign-in to someone signed out', async () => {
      open({ lookup: { kind: 'revoked' }, visitor: signedOut });
      await heading("This invitation can't be used");
      expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
    });

    it('a used link opened by someone already in a workspace goes to the app, not to an error', async () => {
      const { navigate } = open({ lookup: { kind: 'used' }, visitor: member });
      await waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/other/my-issues'));
      expect(screen.queryByRole('heading', { name: "This invitation can't be used" })).toBeNull();
    });

    it('a repeat accept answers used: it checks who is signed in and goes to the app when they are the member', async () => {
      const { user, navigate, whoami } = open({ accept: { kind: 'used' } });
      // The page loaded with the person in no workspace; by the time Accept answers, they are the member.
      whoami.mockResolvedValueOnce({ ...newcomer, workspace: member.workspace });
      await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
      await waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/other/my-issues'));
    });

    it('a used answer for someone in no workspace is the error state', async () => {
      const { user, navigate } = open({ accept: { kind: 'used' } });
      await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
      await heading("This invitation can't be used");
      expect(navigate).not.toHaveBeenCalled();
    });

    it.each(['expired', 'revoked'] as const)('%s while the page was open ends in the error state', async (kind) => {
      const { user } = open({ accept: { kind } });
      await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
      await heading("This invitation can't be used");
    });
  });

  describe('trouble', () => {
    it.each([
      [{ kind: 'offline' }, "Can't reach Thrustq. Check your connection and try again."],
      [{ kind: 'failed' }, 'Something went wrong. Try again.'],
      [{ kind: 'rate-limited', retryAfterSeconds: 120 }, 'Too many tries. Try again in 2 minutes.'],
      [{ kind: 'rate-limited', retryAfterSeconds: undefined }, 'Too many tries. Wait a few minutes and try again.'],
    ] as const)('shows %j and tries again from the button', async (trouble, text) => {
      const { lookup, user } = open({ lookup: trouble });
      await heading("Couldn't open the invitation");
      expect(screen.getByText(text)).toBeTruthy();
      expect(readInvitationToken()).toBe(token);
      lookup.mockResolvedValueOnce({ kind: 'pending', invitation: details });
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      await heading('Join Acme');
      expect(lookup).toHaveBeenCalledTimes(2);
    });

    it('still shows the invitation when who is signed in could not be asked, and Accept finds out', async () => {
      const { user, accept, navigate } = open({ visitor: undefined, accept: { kind: 'signed-out' } });
      await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));
      expect(accept).toHaveBeenCalledOnce();
      await waitFor(() => expect(navigate).toHaveBeenCalledWith('/sign-in?returnTo=%2Finvite'));
    });
  });
});
