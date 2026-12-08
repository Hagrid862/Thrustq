// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BrandLockup } from './brand-lockup';

describe('BrandLockup', () => {
  afterEach(cleanup);

  it('is the mark and the product name, 8 apart', () => {
    const { container } = render(<BrandLockup />);
    const lockup = screen.getByText('Thrustq');
    expect(lockup.className).toContain('gap-8');
    expect(container.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  });
});
