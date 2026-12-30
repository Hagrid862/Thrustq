// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isSettingsPath, lastAppPage, rememberAppPage } from './return';

describe('isSettingsPath', () => {
  it.each(['/acme/settings', '/acme/settings/members', '/acme/settings/teams/t1', '/acme/project/WEB/settings'])(
    'takes %s for a settings page',
    (path) => expect(isSettingsPath(path, 'acme')).toBe(true),
  );

  it.each([
    null,
    '/acme/my-issues',
    '/acme/settingsx',
    '/acme/project/WEB',
    '/acme/project/WEB/overview',
    '/acme/project/WEB/settings/more',
    '/other/settings',
  ])('takes %s for a page of the app', (path) => expect(isSettingsPath(path, 'acme')).toBe(false));
});

describe('the page to go back to', () => {
  beforeEach(() => sessionStorage.clear());

  it('is kept per workspace, and is My issues without one', () => {
    rememberAppPage('acme', '/acme/inbox?unread=1');
    expect(lastAppPage('acme')).toBe('/acme/inbox?unread=1');
    expect(lastAppPage('other')).toBe('/other/my-issues');
  });

  it('is never a page outside the workspace', () => {
    rememberAppPage('acme', 'https://example.com/');
    expect(lastAppPage('acme')).toBe('/acme/my-issues');
  });

  it('is My issues when the browser keeps nothing', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(lastAppPage('acme')).toBe('/acme/my-issues');
    get.mockRestore();
  });
});
