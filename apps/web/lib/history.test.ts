// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { previousPageIsUnder } from './history';

function history(urls: string[], index = urls.length - 1) {
  vi.stubGlobal('navigation', { currentEntry: { index }, entries: () => urls.map((url) => ({ url })) });
}

describe('previousPageIsUnder', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is true when back stays in the workspace', () => {
    history(['http://x/acme/my-issues?view=board', 'http://x/acme/issue/WEB-1']);
    expect(previousPageIsUnder('/acme')).toBe(true);
  });

  it('is false for a page opened directly or from elsewhere', () => {
    history(['http://x/acme/issue/WEB-1']);
    expect(previousPageIsUnder('/acme')).toBe(false);
    history(['http://x/sign-in', 'http://x/acme/issue/WEB-1']);
    expect(previousPageIsUnder('/acme')).toBe(false);
    history(['http://x/acme-two/my-issues', 'http://x/acme/issue/WEB-1']);
    expect(previousPageIsUnder('/acme')).toBe(false);
  });

  it('is false without the Navigation API', () => {
    vi.stubGlobal('navigation', undefined);
    expect(previousPageIsUnder('/acme')).toBe(false);
  });
});
