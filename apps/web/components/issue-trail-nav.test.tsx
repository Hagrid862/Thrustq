// @vitest-environment jsdom
/** Previous and next issue on the issue page (#699). */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearTrails, rememberTrail } from '../lib/issue/trail';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueStore, SECURITY_ISSUE } from '../lib/store/issue-fixture';
import { ANA, WORKSPACE } from '../lib/store/sidebar-fixture';
import { SyncIdentityProvider } from '../lib/sync/provider';
import { IssueTrailNav } from './issue-trail-nav';

const navigate = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => navigate }));

/** As the issue page does it: a new one per issue. */
const page = (issueId: string, store = issueStore()) => (
  <StoreProvider store={store}>
    <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
      <IssueTrailNav key={issueId} workspace="acme" issueId={issueId} />
    </SyncIdentityProvider>
  </StoreProvider>
);

function setup(issueId: string) {
  const user = userEvent.setup();
  render(page(issueId));
  return user;
}

describe('IssueTrailNav', () => {
  afterEach(() => {
    cleanup();
    clearTrails();
    vi.clearAllMocks();
  });

  it('goes through the list the issue was opened from, with J, K and the buttons', async () => {
    rememberTrail(WORKSPACE, ANA, [ISSUE, 'gone', SECURITY_ISSUE]);
    const user = setup(ISSUE);
    expect(screen.getByRole('navigation', { name: 'Previous and next issue' }).textContent).toBe('1 / 2');
    await user.keyboard('k');
    expect(navigate.replace).not.toHaveBeenCalled();
    await user.keyboard('j');
    expect(navigate.replace).toHaveBeenLastCalledWith('/acme/issue/SEC-7');
    await user.click(screen.getByRole('button', { name: 'Next issue' }));
    expect(navigate.replace).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Previous issue' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('gives the button that was used its focus back on the next issue’s page', async () => {
    rememberTrail(WORKSPACE, ANA, [ISSUE, SECURITY_ISSUE]);
    const user = userEvent.setup();
    const store = issueStore();
    const { rerender } = render(page(ISSUE, store));
    screen.getByRole('button', { name: 'Next issue' }).focus();
    await user.keyboard('{Enter}');
    rerender(page(SECURITY_ISSUE, store));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Next issue' }));
  });

  it('shows nothing for an issue that is not in the last list', () => {
    rememberTrail(WORKSPACE, ANA, [SECURITY_ISSUE]);
    setup(ISSUE);
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
