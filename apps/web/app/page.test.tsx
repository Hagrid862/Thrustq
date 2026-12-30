// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Home from './page';

describe('the start page', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('asks who is signed in and starts the first run for a newcomer', async () => {
    const me = {
      user: { id: '0193f100-0000-7000-8000-000000000001', email: 'a@example.test', name: null },
      workspace: null,
      workspaces: [],
      canCreateWorkspace: true,
    };
    const fetch = vi.fn(async () => Response.json(me));
    vi.stubGlobal('fetch', fetch);
    render(<Home />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Name your workspace' })).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith('/api/auth/me', expect.objectContaining({ method: 'GET' }));
  });
});
