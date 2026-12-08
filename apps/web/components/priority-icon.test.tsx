// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { issuePrioritySchema } from '@thrustq/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { PriorityIcon } from './priority-icon';

const names = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'No priority' } as const;

describe('PriorityIcon', () => {
  afterEach(cleanup);

  it.each(issuePrioritySchema.options)('%s is a 16 px image named after the priority', (priority) => {
    render(<PriorityIcon priority={priority} />);
    const icon = screen.getByRole('img', { name: names[priority] });
    expect(icon.getAttribute('width')).toBe('16');
    expect(icon.getAttribute('height')).toBe('16');
  });

  it.each([
    ['high', 3],
    ['medium', 2],
    ['low', 1],
  ] as const)('%s fills %i of three bars', (priority, filled) => {
    render(<PriorityIcon priority={priority} />);
    const icon = screen.getByRole('img');
    expect(icon.querySelectorAll('rect')).toHaveLength(3);
    expect(icon.querySelectorAll('.fill-text-secondary')).toHaveLength(filled);
    expect(icon.querySelectorAll('.fill-text-disabled')).toHaveLength(3 - filled);
  });

  it('draws urgent as a square with "!" and none as three dashes', () => {
    render(
      <>
        <PriorityIcon priority="urgent" />
        <PriorityIcon priority="none" />
      </>,
    );
    const urgent = screen.getByRole('img', { name: 'Urgent' });
    expect(urgent.querySelector('rect')?.classList.contains('fill-priority-urgent')).toBe(true);
    expect(urgent.querySelector('path')).not.toBeNull();
    expect(screen.getByRole('img', { name: 'No priority' }).querySelectorAll('.fill-text-tertiary')).toHaveLength(3);
  });
});
