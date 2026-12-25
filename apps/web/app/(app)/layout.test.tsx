// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { redirectToSignIn } from '../../lib/auth/redirect';
import SignedInLayout from './layout';

vi.mock('../../lib/auth/redirect', () => ({ redirectToSignIn: vi.fn() }));

describe('the signed-in route group', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.mocked(redirectToSignIn).mockClear();
  });

  it('asks GET /api/auth/me and sends a signed-out visitor to sign-in', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ code: 'unauthorized' }), { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    render(<SignedInLayout>Issues</SignedInLayout>);
    expect(screen.getByText('Issues')).toBeTruthy();
    await vi.waitFor(() => expect(redirectToSignIn).toHaveBeenCalledOnce());
    expect(fetch).toHaveBeenCalledWith('/api/auth/me', expect.objectContaining({ method: 'GET' }));
  });

  it('stays on the page with a session', async () => {
    const me = {
      user: { id: '0193f100-0000-7000-8000-000000000001', email: 'a@example.test', name: null },
      workspace: { id: '0193f100-0000-7000-8000-000000000002', name: 'Acme', slug: 'acme', role: 'owner' },
      workspaces: [
        { id: '0193f100-0000-7000-8000-000000000002', name: 'Acme', slug: 'acme', role: 'owner', logoId: null },
      ],
      canCreateWorkspace: false,
    };
    const fetch = vi.fn(async () => Response.json(me));
    vi.stubGlobal('fetch', fetch);
    render(<SignedInLayout>Issues</SignedInLayout>);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(redirectToSignIn).not.toHaveBeenCalled();
    expect(screen.getByText('Issues')).toBeTruthy();
  });
});
