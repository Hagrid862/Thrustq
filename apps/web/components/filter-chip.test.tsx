// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilterChip } from './filter-chip';

describe('FilterChip', () => {
  afterEach(cleanup);

  it('reads "Field: Value" and names the remove button after the field', () => {
    render(<FilterChip field="Status" value="Todo, In Progress" onRemove={() => {}} />);
    const body = screen.getByRole('button', { name: 'Status: Todo, In Progress' });
    const remove = screen.getByRole('button', { name: 'Remove Status filter' });
    expect(body.getAttribute('type')).toBe('button');
    expect(remove.getAttribute('type')).toBe('button');
    expect(body.parentElement?.classList.contains('bg-surface-raised')).toBe(true);
    expect(remove.querySelector('svg')?.getAttribute('width')).toBe('14');
    expect(remove.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('spaces a word operator from the field and the value: "Label is not Bug"', () => {
    render(<FilterChip field="Label" operator="is not" value="Bug" onRemove={() => {}} />);
    expect(screen.getByRole('button', { name: 'Label is not Bug' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Label filter' })).toBeTruthy();
  });

  it('reaches both buttons with Tab and removes with Enter or Space', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const onRemove = vi.fn();
    render(<FilterChip field="Status" value="Todo" onClick={onClick} onRemove={onRemove} />);

    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Status: Todo' }));
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onRemove).not.toHaveBeenCalled();

    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove Status filter' }));
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onRemove).toHaveBeenCalledTimes(2);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('keeps the remove button from opening the filter on click', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const onRemove = vi.fn();
    render(<FilterChip field="Label" value="Bug" onClick={onClick} onRemove={onRemove} />);
    await user.click(screen.getByRole('button', { name: 'Remove Label filter' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('has the dashed add chip, named "Filter"', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<FilterChip kind="add" onClick={onClick} />);
    const add = screen.getByRole('button', { name: 'Filter' });
    expect(add.classList.contains('border-dashed')).toBe(true);
    expect(add.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    await user.tab();
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('has the overflow chip, read as the number of hidden filters', () => {
    render(
      <>
        <FilterChip kind="overflow" count={1} />
        <FilterChip kind="overflow" count={2} />
      </>,
    );
    expect(screen.getByRole('button', { name: '+1 more filter' }).textContent).toBe('+1');
    expect(screen.getByRole('button', { name: '+2 more filters' }).textContent).toBe('+2');
  });
});
