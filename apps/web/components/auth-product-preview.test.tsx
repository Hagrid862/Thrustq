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

  it('gives every card the details row of a board card (124 px: 100 plus the 16 px row and its 8 px gap)', () => {
    render(<AuthProductPreview />);
    for (const id of ['WEB-41', 'WEB-42', 'WEB-43']) {
      const card = screen.getByText(id).closest('.rounded-8');
      // 12 + 20 (priority row) + 8 + 20 (title) + 8 + 16 (details) + 8 + 20 (labels) + 12 = 124. jsdom has no layout,
      // so the parts of that sum are what is pinned.
      expect(card?.className).toContain('p-12');
      expect(card?.className).toContain('gap-8');
      expect(card?.querySelectorAll('.h-16 svg').length).toBeGreaterThan(0);
    }
    expect(screen.getByText('Dec 12')).toBeTruthy();
    expect(screen.getByText('2/5')).toBeTruthy();
  });
});
