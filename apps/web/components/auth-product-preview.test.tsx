// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthProductPreview } from './auth-product-preview';

describe('AuthProductPreview', () => {
  afterEach(cleanup);

  it('draws three board cards, default, selected and dragging, and a key hint, all hidden from screen readers', () => {
    const { container } = render(<AuthProductPreview />);
    expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
    const cards = ['WEB-41', 'WEB-42', 'WEB-43'].map((id) => screen.getByText(id).closest('.rounded-8')?.className);
    expect(cards[0]).toContain('bg-surface-raised');
    expect(cards[1]).toContain('bg-surface-selected');
    expect(cards[2]).toContain('shadow-overlay');
    expect(screen.getByText(/to move to the next status/).querySelector('kbd')).toBeTruthy();
  });
});
