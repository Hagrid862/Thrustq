// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const replace = vi.fn<(url: string) => void>();
const realLocation = window.location;
const pageShow = (persisted: boolean) => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted }));

/** jsdom can't navigate, so the location is replaced with one that records the redirect. */
function visit(path: string) {
  const { pathname, search, hash } = new URL(path, 'https://thrustq.example');
  Object.defineProperty(window, 'location', { configurable: true, value: { pathname, search, hash, replace } });
}

describe('redirectToSignIn', () => {
  // A fresh module per test, like a fresh page load.
  let redirectToSignIn: () => void;

  beforeEach(async () => {
    vi.resetModules();
    replace.mockClear();
    ({ redirectToSignIn } = await import('./redirect'));
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  });

  it('goes to sign-in with the page to return to', () => {
    visit('/web/issues?status=todo#top');
    redirectToSignIn();
    expect(replace).toHaveBeenCalledExactlyOnceWith('/sign-in?returnTo=%2Fweb%2Fissues%3Fstatus%3Dtodo%23top');
  });

  it('redirects once when many requests fail together', () => {
    visit('/web/issues');
    redirectToSignIn();
    redirectToSignIn();
    redirectToSignIn();
    expect(replace).toHaveBeenCalledOnce();
  });

  it.each(['/sign-in', '/sign-in?returnTo=%2Fweb', '/sign-in/verify'])('does nothing on %s, so no loop', (path) => {
    visit(path);
    redirectToSignIn();
    expect(replace).not.toHaveBeenCalled();
  });

  it('can redirect again after the page is restored by Back', () => {
    visit('/web/issues');
    redirectToSignIn();
    pageShow(true);
    redirectToSignIn();
    expect(replace).toHaveBeenCalledTimes(2);
  });

  it('stays at one redirect when the page finishes loading after the first 401', () => {
    visit('/web/issues');
    redirectToSignIn();
    pageShow(false);
    redirectToSignIn();
    expect(replace).toHaveBeenCalledOnce();
  });
});
