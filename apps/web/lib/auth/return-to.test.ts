import { describe, expect, it } from 'vitest';
import { safeReturnTo, signInPath } from './return-to';

describe('safeReturnTo', () => {
  it.each(['/', '/web/issue/WEB-42', '/web/issues?status=todo&sort=priority#top', '/sign-input', '/apiary'])(
    'keeps the path %j',
    (path) => {
      expect(safeReturnTo(path)).toBe(path);
    },
  );

  it.each([
    null,
    undefined,
    '',
    'web/issues',
    'https://evil.example',
    'javascript:alert(1)',
    '//evil.example',
    '//[',
    '/\\evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    '/.//evil.example',
    '/a/..//evil.example',
    '/%2e//evil.example',
  ])('refuses %j', (value) => {
    expect(safeReturnTo(value)).toBe('/');
  });

  it.each(['/sign-in', '/sign-in/verify', '/sign-in?returnTo=%2F', '/a/../sign-in', '/api/auth/me', '/api'])(
    'does not return to %j',
    (value) => {
      expect(safeReturnTo(value)).toBe('/');
    },
  );

  it('never resolves to another origin', () => {
    for (const value of ['/%2F%2Fevil.example', '/%5Cevil.example', '/@evil.example', '/ /evil.example']) {
      expect(new URL(safeReturnTo(value), 'https://thrustq.example').origin).toBe('https://thrustq.example');
    }
  });
});

describe('signInPath', () => {
  it('carries the wanted page, which reads back unchanged', () => {
    const path = signInPath('/web/issues?status=todo&sort=priority#top');
    const url = new URL(path, 'https://thrustq.example');
    expect(url.pathname).toBe('/sign-in');
    expect(url.searchParams.get('returnTo')).toBe('/web/issues?status=todo&sort=priority#top');
  });

  it('is the bare route when there is nowhere particular to return to', () => {
    expect(signInPath()).toBe('/sign-in');
    expect(signInPath('/')).toBe('/sign-in');
    expect(signInPath('//evil.example')).toBe('/sign-in');
  });
});
