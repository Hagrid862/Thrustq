// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../lib/api/error';
import { redirectToSignIn } from '../lib/auth/redirect';
import { enqueueMutation, openLocalDatabase, uuid7 } from '../lib/local-db';
import { useFreshIndexedDb } from '../lib/local-db/testing';
import { SKELETON_DELAY_MS } from './delayed';
import { StartScreen } from './start-screen';

vi.mock('../lib/auth/redirect', () => ({ redirectToSignIn: vi.fn() }));

const user = { id: '0193f100-0000-7000-8000-000000000001', email: 'ana@example.com', name: null };
const workspace = { id: '0193f100-0000-7000-8000-000000000002', name: 'Acme', slug: 'acme', role: 'owner' as const };
const newcomer = { user, workspace: null, workspaces: [], canCreateWorkspace: true };
const refused = { user, workspace: null, workspaces: [], canCreateWorkspace: false };
const member = { user, workspace, workspaces: [{ ...workspace, logoId: null }], canCreateWorkspace: false };

const created = {
  workspace,
  team: { id: '0193f100-0000-7000-8000-000000000003', name: 'Acme' },
  triageProject: { id: '0193f100-0000-7000-8000-000000000004', name: 'Triage', prefix: 'ACM' },
};

/** The API behind the real `api` client: `me`, workspace creation and sign-out. */
function stubApi(me: object, create: () => Response = () => Response.json(created, { status: 201 })) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
    if (url === '/api/auth/me') return Response.json(me);
    if (url === '/api/workspaces') return create();
    return Response.json({ status: 'signed_out' });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const requests = (fetch: ReturnType<typeof stubApi>) => fetch.mock.calls.map(([url]) => url);
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('StartScreen', () => {
  // Signing out deletes the local databases, so every test needs an IndexedDB.
  beforeEach(() => useFreshIndexedDb());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.mocked(redirectToSignIn).mockClear();
    window.history.replaceState(null, '', '/');
    localStorage.clear();
    sessionStorage.clear();
  });

  describe('another workspace (#716)', () => {
    beforeEach(() => window.history.replaceState(null, '', '/?new-workspace'));

    it('shows the form to someone who has one and may make another, and opens the new one', async () => {
      const fetch = stubApi({ ...member, canCreateWorkspace: true });
      const navigate = vi.fn();
      render(<StartScreen navigate={navigate} />);
      await heading('Create a workspace');
      expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe('/');
      expect(screen.queryByRole('button', { name: 'Use a different email' })).toBeNull();
      await userEvent.setup().keyboard('Acme{Enter}');
      await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/acme/project/ACM?first-run'));
      expect(requests(fetch)).toContain('/api/workspaces');
    });

    it('sends someone who may not create one on to their workspace', async () => {
      stubApi(member);
      const navigate = vi.fn();
      render(<StartScreen navigate={navigate} />);
      await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/acme/my-issues'));
      expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('is the first run for someone in no workspace', async () => {
      stubApi(newcomer);
      render(<StartScreen navigate={vi.fn()} />);
      await heading('Name your workspace');
    });
  });

  it('takes a new allowlisted user from the name to the app in one pass', async () => {
    const fetch = stubApi(newcomer);
    const navigate = vi.fn();
    render(<StartScreen navigate={navigate} />);
    await heading('Name your workspace');
    expect(screen.getByRole('contentinfo').textContent).toBe('Signed in as ana@example.com. Use a different email');
    await userEvent.setup().keyboard('Acme{Enter}');
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/acme/project/ACM?first-run'));
    expect(requests(fetch)).toEqual(['/api/auth/me', '/api/workspaces']);
  });

  it('never shows the screen to someone with a workspace: it opens My issues', async () => {
    stubApi(member);
    const navigate = vi.fn();
    render(<StartScreen navigate={navigate} />);
    expect(screen.queryByRole('textbox')).toBeNull();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/acme/my-issues'));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Name your workspace' })).toBeNull();
  });

  it('navigates once under StrictMode', async () => {
    stubApi(member);
    const navigate = vi.fn();
    render(
      <StrictMode>
        <StartScreen navigate={navigate} />
      </StrictMode>,
    );
    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(navigate).toHaveBeenCalledOnce();
  });

  it('shows invite-only to someone who may not create a workspace, with a way out', async () => {
    const fetch = stubApi(refused);
    const navigate = vi.fn();
    render(<StartScreen navigate={navigate} />);
    await heading('Thrustq is invite-only for now');
    expect(screen.queryByRole('textbox')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Use a different email' }));
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/sign-in'));
    expect(requests(fetch)).toEqual(['/api/auth/me', '/api/auth/sign-out']);
  });

  it('switches to invite-only when the creation is refused', async () => {
    stubApi(newcomer, () => Response.json({ code: 'forbidden', message: 'm', requestId: 'r' }, { status: 403 }));
    render(<StartScreen navigate={vi.fn()} />);
    await heading('Name your workspace');
    await userEvent.setup().keyboard('Acme{Enter}');
    await heading('Thrustq is invite-only for now');
  });

  it('opens the workspace opened last, when the person has several', async () => {
    const other = { id: '0193f100-0000-7000-8000-000000000005', name: 'Beta', slug: 'beta', role: 'member' as const };
    stubApi({ ...member, workspaces: [...member.workspaces, { ...other, logoId: null }] });
    localStorage.setItem('thrustq:last-workspace', JSON.stringify({ userId: user.id, workspaceId: other.id }));
    const navigate = vi.fn();
    render(<StartScreen navigate={navigate} />);
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/beta/my-issues'));
  });

  it('lets someone on the wrong address sign out before creating anything, leaving nothing behind', async () => {
    const fetch = stubApi(newcomer);
    localStorage.setItem('thrustq:workspace:acme', JSON.stringify({ userId: user.id, workspaceId: workspace.id }));
    localStorage.setItem(`thrustq:comment-draft:${user.id}:${workspace.id}:x`, 'typed');
    const navigate = vi.fn();
    render(<StartScreen navigate={navigate} />);
    await heading('Name your workspace');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Use a different email' }));
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/sign-in'));
    expect(requests(fetch)).toEqual(['/api/auth/me', '/api/auth/sign-out']);
    expect(Object.keys(localStorage)).toEqual(['thrustq:signed-out']);
  });

  it.each([
    ['create', newcomer, 'Name your workspace'],
    ['invite-only', refused, 'Thrustq is invite-only for now'],
  ])('asks before signing out would lose unsent changes (%s)', async (_, me, title) => {
    const navigate = vi.fn();
    const perform = vi.fn(async () => {});
    render(<StartScreen load={async () => me} navigate={navigate} prepare={async () => 2} signOut={perform} />);
    await heading(title);
    const person = userEvent.setup();
    await person.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(screen.getByRole('alertdialog').textContent).toContain('2 changes have not reached the server yet');
    expect(perform).not.toHaveBeenCalled();
    await person.click(screen.getByRole('button', { name: 'Sign out and discard' }));
    expect(perform).toHaveBeenCalledOnce();
  });

  it('says what was deleted with a workspace the person lost, once', async () => {
    const { db } = await openLocalDatabase(user.id, workspace.id);
    await enqueueMutation(db, {
      mutation_id: uuid7(),
      name: 'issue.set_status',
      args: { issue_id: created.team.id, status: 'done' },
    });
    db.close();
    stubApi(refused);
    const first = render(<StartScreen navigate={vi.fn()} />);
    await heading('Thrustq is invite-only for now');
    expect((await screen.findByText(/had not reached the server/)).textContent).toContain('1 change');
    first.unmount();

    render(<StartScreen navigate={vi.fn()} />);
    await heading('Thrustq is invite-only for now');
    expect(screen.queryByText(/had not reached the server/)).toBeNull();
  });

  it('draws nothing but a late "Loading…" while it asks', () => {
    vi.useFakeTimers();
    render(<StartScreen load={() => new Promise(() => {})} />);
    expect(screen.queryByText('Loading…')).toBeNull();
    act(() => vi.advanceTimersByTime(SKELETON_DELAY_MS));
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('offers another try when the API cannot be reached', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new ApiRequestError('m', { code: 'network_error', status: 0 }))
      .mockResolvedValueOnce(newcomer);
    render(<StartScreen load={load} />);
    await heading("Can't reach Thrustq");
    expect(screen.getByRole('alert').textContent).toMatch(/Check your connection/);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    await heading('Name your workspace');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not blame the connection for a server error', async () => {
    render(
      <StartScreen load={() => Promise.reject(new ApiRequestError('m', { code: 'internal_error', status: 500 }))} />,
    );
    await heading('Something went wrong');
  });

  it('leaves a signed-out visitor to the client, which sends them to sign-in', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    const navigate = vi.fn();
    render(<StartScreen navigate={navigate} />);
    await vi.waitFor(() => expect(redirectToSignIn).toHaveBeenCalledOnce());
    expect(screen.queryByRole('button')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });
});
