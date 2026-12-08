// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DesignPage from './page';

describe('development design page', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it('lists tokens by their Figma name and CSS variable', () => {
    render(<DesignPage />);
    for (const [figmaName, cssName] of [
      ['surface/bg', '--surface-bg'],
      ['avatar/16', '--avatar-16'],
      ['space/8', '--space-8'],
      ['radius/full', '--radius-full'],
      ['size/col-id', '--size-col-id'],
      ['motion/menu-in', '--motion-menu-in'],
    ] as const) {
      expect(screen.getByText(figmaName)).toBeDefined();
      expect(screen.getByText(cssName)).toBeDefined();
    }
    expect(screen.getByText('text-issue-title')).toBeDefined();
  });

  it('does not exist in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => render(<DesignPage />)).toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });
});
