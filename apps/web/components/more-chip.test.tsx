// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MoreChip } from './more-chip';

describe('MoreChip', () => {
  afterEach(cleanup);

  it('shows "+n" and reads it as the number of hidden labels', () => {
    render(
      <>
        <MoreChip count={1} />
        <MoreChip count={3} />
      </>,
    );
    expect(screen.getByText('+1').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByText('1 more label').classList.contains('sr-only')).toBe(true);
    expect(screen.getByText('3 more labels')).toBeDefined();
  });
});
