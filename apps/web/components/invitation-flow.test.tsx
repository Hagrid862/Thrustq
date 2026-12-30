// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InvitationAccept } from './invitation-accept';
import { SignInEmailForm } from './sign-in-email-form';

const token = `${'x'.repeat(40)}abc`;
const id = '0198f3a0-0000-7000-8000-000000000001';

const details = {
  kind: 'link',
  workspace: { id, name: 'Acme', slug: 'acme' },
  role: 'member',
  team: { id, name: 'Web' },
  project: { id, name: 'Web app', prefix: 'WEB' },
  invitedBy: { name: 'Ana Kowalska', email: 'ana@example.com' },
  emailHint: null,
  expiresAt: '2026-12-17T10:00:00.000Z',
};

/**
 * F3 for a person who never used Thrustq, over a fake API: link → sign in carrying the invitation → back on the
 * invitation → Accept → the project. The screens it passes through are the real ones; the count of steps is what
 * success criterion 4 ("from the email to seeing the project in under 2 minutes") depends on.
 */
describe('from the invitation email to the project', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('takes a new person four steps: open the link, send the sign-in email, come back, Accept', async () => {
    let signedIn = false;
    const requests: string[] = [];
    const bodies: Record<string, unknown> = {};
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof globalThis.fetch>(async (input, init) => {
        const url = String(input);
        requests.push(url);
        if (init?.body) bodies[url] = JSON.parse(String(init.body));
        switch (url) {
          case '/api/auth/me':
            return signedIn
              ? Response.json({ user: { id, email: 'ben@example.com', name: null }, workspace: null, workspaces: [] })
              : Response.json({ code: 'unauthorized', message: 'm', requestId: 'r' }, { status: 401 });
          case '/api/invitations/lookup':
            return Response.json({ status: 'pending', invitation: details });
          case '/api/auth/sign-in':
            return Response.json({ status: 'email_sent' });
          default:
            return Response.json({
              status: 'accepted',
              workspace: { id, name: 'Acme', slug: 'acme' },
              teamId: id,
              projectId: id,
            });
        }
      }),
    );
    const user = userEvent.setup();

    // 1. The link from the email: signed out, so the invitation says "Sign in to accept".
    window.history.replaceState(null, '', `/invite#token=${token}`);
    const first = render(<InvitationAccept navigate={vi.fn()} />);
    const link = await screen.findByRole('link', { name: 'Sign in to accept' });
    expect(link.getAttribute('href')).toBe('/sign-in?returnTo=%2Finvite');
    first.unmount();

    // 2. Sign-in, returning to the invitation: the request carries the token and the page to return to.
    const onDone = vi.fn();
    const form = render(<SignInEmailForm returnTo="/invite" onDone={onDone} />);
    await user.type(screen.getByRole('textbox', { name: 'Email' }), 'ben@example.com{Enter}');
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ kind: 'sent', email: 'ben@example.com' }));
    expect(bodies['/api/auth/sign-in']).toEqual({
      email: 'ben@example.com',
      redirectPath: '/invite',
      invitationToken: token,
    });
    form.unmount();

    // 3. The sign-in code works; the browser opens /invite with no fragment, and the kept token finds the invitation.
    signedIn = true;
    window.history.replaceState(null, '', '/invite');
    const navigate = vi.fn();
    render(<InvitationAccept navigate={navigate} />);
    await user.click(await screen.findByRole('button', { name: 'Accept invitation' }));

    // 4. Accepted: the invited project.
    await waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/acme/project/WEB'));
    expect(bodies['/api/invitations/accept']).toEqual({ token });
    // The token never appeared in an address.
    expect(requests.some((url) => url.includes(token))).toBe(false);
  });
});
