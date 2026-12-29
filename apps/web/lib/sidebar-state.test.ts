// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clampSidebarWidth,
  parseSidebarMode,
  parseSidebarWidth,
  SIDEBAR_MODE_COOKIE,
  SIDEBAR_WIDTH_COOKIE,
  saveSidebarMode,
  saveSidebarWidth,
} from './sidebar-state';

function cookie(name: string) {
  return document.cookie
    .split('; ')
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

describe('sidebar state', () => {
  afterEach(() => {
    saveSidebarMode('expanded');
    saveSidebarWidth(null);
  });

  it('keeps the width between 200 and 320', () => {
    expect(clampSidebarWidth(120)).toBe(200);
    expect(clampSidebarWidth(260.4)).toBe(260);
    expect(clampSidebarWidth(900)).toBe(320);
  });

  it('reads only the values it writes', () => {
    expect(parseSidebarMode('1')).toBe('hidden');
    expect(parseSidebarMode('rail')).toBe('rail');
    expect(parseSidebarMode(undefined)).toBe('expanded');
    expect(parseSidebarMode('true')).toBe('expanded');
    expect(parseSidebarWidth('260')).toBe(260);
    expect(parseSidebarWidth('999')).toBe(320);
    expect(parseSidebarWidth(undefined)).toBeNull();
    expect(parseSidebarWidth('wide')).toBeNull();
    expect(parseSidebarWidth('-40')).toBeNull();
  });

  it('remembers the mode and the width in cookies and forgets the defaults', () => {
    saveSidebarMode('hidden');
    saveSidebarWidth(410);
    expect(cookie(SIDEBAR_MODE_COOKIE)).toBe('1');
    expect(cookie(SIDEBAR_WIDTH_COOKIE)).toBe('320');
    saveSidebarMode('rail');
    expect(cookie(SIDEBAR_MODE_COOKIE)).toBe('rail');
    saveSidebarMode('expanded');
    saveSidebarWidth(null);
    expect(cookie(SIDEBAR_MODE_COOKIE)).toBeUndefined();
    expect(cookie(SIDEBAR_WIDTH_COOKIE)).toBeUndefined();
  });

  it('writes the cookie SameSite=Lax, and Secure only on an https page', () => {
    const written: string[] = [];
    const spy = vi.spyOn(document, 'cookie', 'set').mockImplementation((value) => {
      written.push(value);
    });
    saveSidebarWidth(260);
    vi.stubGlobal('location', { protocol: 'https:' });
    saveSidebarWidth(270);
    vi.unstubAllGlobals();
    spy.mockRestore();
    expect(written[0]).toMatch(/samesite=lax$/);
    expect(written[1]).toMatch(/samesite=lax; secure$/);
  });
});
