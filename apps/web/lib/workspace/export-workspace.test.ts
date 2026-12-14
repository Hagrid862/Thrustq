// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportUrl, startExport } from './export-workspace';

describe('exportUrl', () => {
  it('is the same-origin export endpoint of the workspace', () => {
    expect(exportUrl('0198a7e0-0000-7000-8000-000000000001')).toBe(
      '/api/workspaces/0198a7e0-0000-7000-8000-000000000001/export',
    );
  });

  it('keeps an odd id inside its path segment', () => {
    expect(exportUrl('a/b?c')).toBe('/api/workspaces/a%2Fb%3Fc/export');
  });
});

describe('startExport', () => {
  afterEach(() => vi.restoreAllMocks());

  it('clicks a download link to the endpoint and leaves nothing in the page', () => {
    const clicked: { href: string; download: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.getAttribute('href') ?? '', download: this.getAttribute('download') ?? 'none' });
      // The link is in the page while it is clicked, so every browser follows it.
      expect(document.body.contains(this)).toBe(true);
    });
    startExport('w1');
    expect(clicked).toEqual([{ href: '/api/workspaces/w1/export', download: '' }]);
    expect(document.querySelector('a')).toBeNull();
  });
});
