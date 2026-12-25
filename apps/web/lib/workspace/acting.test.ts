// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeIdentityHint } from '../sync/identity-hint';
import { inWorkspace } from './acting';

const WORKSPACE = '01900000-0000-7000-8000-000000000001';

function stubMe(workspaces: { id: string; slug: string }[]) {
  const fetch = vi.fn(async () =>
    Response.json({
      user: { id: '01900000-0000-7000-8000-00000000000a', email: 'ana@example.com', name: null },
      workspace: null,
      workspaces: workspaces.map((row) => ({ ...row, name: row.slug, role: 'member', logoId: null })),
      canCreateWorkspace: false,
    }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('inWorkspace (#716)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('names the workspace whose address is on screen, without asking when it is remembered', async () => {
    const fetch = stubMe([]);
    writeIdentityHint('globex', { userId: 'u', workspaceId: WORKSPACE });
    window.history.replaceState(null, '', '/globex/settings/webhooks');
    await expect(inWorkspace()).resolves.toEqual({ query: { workspace_id: WORKSPACE } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks who is signed in when nothing is remembered for the address', async () => {
    stubMe([{ id: WORKSPACE, slug: 'globex' }]);
    window.history.replaceState(null, '', '/globex/settings');
    await expect(inWorkspace()).resolves.toEqual({ query: { workspace_id: WORKSPACE } });
  });

  it('takes the one workspace an API from before several of them answers', async () => {
    const user = { id: '01900000-0000-7000-8000-00000000000a', email: 'ana@example.com', name: null };
    const workspace = { id: WORKSPACE, name: 'Globex', slug: 'globex' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ user, workspace })),
    );
    window.history.replaceState(null, '', '/globex/settings');
    await expect(inWorkspace()).resolves.toEqual({ query: { workspace_id: WORKSPACE } });
  });

  it('names none on a page of no workspace, or of one the person is not in', async () => {
    stubMe([{ id: WORKSPACE, slug: 'globex' }]);
    await expect(inWorkspace()).resolves.toEqual({});
    window.history.replaceState(null, '', '/elsewhere/settings');
    await expect(inWorkspace()).resolves.toEqual({});
  });
});
