// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MoreChip } from './more-chip';

describe('MoreChip', () => {
  afterEach(cleanup);

  it('shows "+n" and reads it as the number of hidden labels', () => {
    const { container } = render(
      <>
        <MoreChip count={1} />
        <MoreChip count={3} />
      </>,
    );
    // Drawn by CSS, so "+1" is no word a button that holds the chip would have to say (WCAG 2.5.3).
    expect(container.querySelector('[data-more="+1"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.textContent).toBe('1 more label3 more labels');
    expect(screen.getByText('1 more label').classList.contains('sr-only')).toBe(true);
    expect(screen.getByText('3 more labels')).toBeDefined();
  });
});
