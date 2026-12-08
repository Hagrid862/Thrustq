// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LabelChip } from './label-chip';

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
});
