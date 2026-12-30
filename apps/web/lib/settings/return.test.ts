// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAppPages, isSettingsPath, lastAppPage, rememberAppPage } from './return';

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

  it('is kept per person and workspace, and is My issues without one', () => {
    rememberAppPage('ana', 'acme', '/acme/inbox?unread=1');
    expect(lastAppPage('ana', 'acme')).toBe('/acme/inbox?unread=1');
    expect(lastAppPage('ana', 'other')).toBe('/other/my-issues');
    expect(lastAppPage('ben', 'acme')).toBe('/acme/my-issues');
    expect(lastAppPage(null, 'acme')).toBe('/acme/my-issues');
  });

  it('is forgotten at sign-out, and for everyone but the person who is signed in', () => {
    rememberAppPage('ana', 'acme', '/acme/inbox');
    rememberAppPage('ben', 'acme', '/acme/projects');
    sessionStorage.setItem('unrelated', 'kept');
    clearAppPages('ben');
    expect(lastAppPage('ana', 'acme')).toBe('/acme/my-issues');
    expect(lastAppPage('ben', 'acme')).toBe('/acme/projects');
    clearAppPages();
    expect(lastAppPage('ben', 'acme')).toBe('/acme/my-issues');
    expect(sessionStorage.getItem('unrelated')).toBe('kept');
  });

  it('is never a page outside the workspace', () => {
    rememberAppPage('ana', 'acme', 'https://example.com/');
    expect(lastAppPage('ana', 'acme')).toBe('/acme/my-issues');
  });

  it('is My issues when the browser keeps nothing', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(lastAppPage('ana', 'acme')).toBe('/acme/my-issues');
    get.mockRestore();
  });
});
