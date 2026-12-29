// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LabelChip, LabelDot } from './label-chip';

describe('LabelChip', () => {
  afterEach(cleanup);

  it.each(['red', 'blue', 'purple', 'orange', 'green'] as const)('shows a decorative %s dot and the name', (color) => {
    render(
      <LabelChip color={color} data-testid="chip">
        Bug
      </LabelChip>,
    );
    const chip = screen.getByTestId('chip');
    expect(chip.textContent).toBe('Bug');
    expect(chip.classList.contains('border-border-strong')).toBe(true);
    const dot = chip.querySelector('[aria-hidden]');
    expect(dot?.classList.contains(`bg-label-${color}`)).toBe(true);
  });

  it('draws a 6 px dot in the chip and the 8 px dot elsewhere, never both sizes at once', () => {
    render(
      <LabelChip color="red" data-testid="chip">
        Bug
      </LabelChip>,
    );
    const chipDot = screen.getByTestId('chip').querySelector('[aria-hidden]');
    expect(chipDot?.classList.contains('size-1.5')).toBe(true);
    expect(chipDot?.classList.contains('size-2')).toBe(false);
    const { container } = render(<LabelDot color="blue" />);
    expect(container.querySelector('[aria-hidden]')?.classList.contains('size-2')).toBe(true);
  });
});
