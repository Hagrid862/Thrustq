// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilterToggle } from './filter-toggle';

describe('FilterToggle', () => {
  afterEach(cleanup);

  it('is a button named Filter, not pressed while the panel is closed', async () => {
    const onClick = vi.fn();
    render(<FilterToggle onClick={onClick} />);
    const button = screen.getByRole('button', { name: 'Filter' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.classList.contains('bg-surface-selected')).toBe(false);
    await userEvent.setup().click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('marks an open panel without the dot of set filters', () => {
    render(<FilterToggle active={false} pressed />);
    const button = screen.getByRole('button', { name: 'Filter' });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.classList.contains('bg-surface-selected')).toBe(true);
    expect(button.classList.contains('after:bg-accent-focus')).toBe(false);
  });

  it('is pressed and selected while the panel is open or filters are set', () => {
    render(<FilterToggle active />);
    const button = screen.getByRole('button', { name: 'Filter' });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.classList.contains('bg-surface-selected')).toBe(true);
  });

  it('shows the number of selected values only above zero', () => {
    const { rerender } = render(<FilterToggle count={0} />);
    expect(screen.getByRole('button', { name: 'Filter' })).toBeDefined();
    rerender(<FilterToggle count={3} />);
    expect(screen.getByRole('button', { name: 'Filter, 3 selected' })).toBeDefined();
  });

  it('can be disabled until its panel exists', async () => {
    const onClick = vi.fn();
    render(<FilterToggle disabled onClick={onClick} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Filter' }));
    expect(onClick).not.toHaveBeenCalled();
  });
});
