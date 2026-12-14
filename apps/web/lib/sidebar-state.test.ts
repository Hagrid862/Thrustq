// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clampSidebarWidth,
  parseSidebarCollapsed,
  parseSidebarWidth,
  SIDEBAR_COLLAPSED_COOKIE,
  SIDEBAR_WIDTH_COOKIE,
  saveSidebarCollapsed,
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
    saveSidebarCollapsed(false);
    saveSidebarWidth(null);
  });

  it('keeps the width between 200 and 320', () => {
    expect(clampSidebarWidth(120)).toBe(200);
    expect(clampSidebarWidth(260.4)).toBe(260);
    expect(clampSidebarWidth(900)).toBe(320);
  });

  it('reads only the values it writes', () => {
    expect(parseSidebarCollapsed('1')).toBe(true);
    expect(parseSidebarCollapsed(undefined)).toBe(false);
    expect(parseSidebarCollapsed('true')).toBe(false);
    expect(parseSidebarWidth('260')).toBe(260);
    expect(parseSidebarWidth('999')).toBe(320);
    expect(parseSidebarWidth(undefined)).toBeNull();
    expect(parseSidebarWidth('wide')).toBeNull();
    expect(parseSidebarWidth('-40')).toBeNull();
  });

  it('remembers collapse and width in cookies and forgets the defaults', () => {
    saveSidebarCollapsed(true);
    saveSidebarWidth(410);
    expect(cookie(SIDEBAR_COLLAPSED_COOKIE)).toBe('1');
    expect(cookie(SIDEBAR_WIDTH_COOKIE)).toBe('320');
    saveSidebarCollapsed(false);
    saveSidebarWidth(null);
    expect(cookie(SIDEBAR_COLLAPSED_COOKIE)).toBeUndefined();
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
