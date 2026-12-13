// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CountBadge } from './count-badge';

afterEach(cleanup);

describe('CountBadge', () => {
  it('shows the count to the eye and the count with its label to a screen reader, once each', () => {
    const { container } = render(<CountBadge count={3} label="new" />);
    expect(screen.getByText('3').getAttribute('aria-hidden')).toBe('true');
    expect(container.textContent).toBe('3, 3 new');
    expect(container.querySelector('.sr-only')?.textContent).toBe(', 3 new');
  });

  it('is nothing at zero', () => {
    const { container } = render(<CountBadge count={0} label="new" />);
    expect(container.innerHTML).toBe('');
  });
});
