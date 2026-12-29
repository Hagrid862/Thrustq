// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isChecked } from '../lib/testing/checked';
import { FilterSection, type FilterSectionOption } from './filter-section';

const options: FilterSectionOption[] = [
  { value: 'todo', label: 'Todo', checked: true },
  { value: 'done', label: 'Done', checked: false },
];

function section(props: Partial<React.ComponentProps<typeof FilterSection>> = {}) {
  const onToggleCollapsed = vi.fn();
  const onToggle = vi.fn();
  render(
    <FilterSection
      name="Status"
      count={1}
      collapsed={false}
      onToggleCollapsed={onToggleCollapsed}
      options={options}
      onToggle={onToggle}
      {...props}
    />,
  );
  return { onToggleCollapsed, onToggle, user: userEvent.setup() };
}

describe('FilterSection', () => {
  afterEach(cleanup);

  it('is a header button with aria-expanded over a group of checkboxes', () => {
    section();
    const header = screen.getByRole('button', { name: 'Status' });
    expect(header.getAttribute('aria-expanded')).toBe('true');
    const group = screen.getByRole('group', { name: 'Status' });
    expect(header.getAttribute('aria-controls')).toBe(group.id);
    expect(isChecked(within(group).getByRole('checkbox', { name: 'Todo' }))).toBe(true);
    expect(isChecked(within(group).getByRole('checkbox', { name: 'Done' }))).toBe(false);
  });

  it('toggles with Enter and with Space on the header', async () => {
    const { onToggleCollapsed, user } = section();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Status' }));
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onToggleCollapsed).toHaveBeenCalledTimes(2);
  });

  it('hides the options while collapsed and shows the number selected instead', () => {
    section({ collapsed: true, count: 2 });
    expect(screen.getByRole('button', { name: 'Status, 2 selected' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('shows no number at zero, or while open (the checkmarks show it)', () => {
    section({ collapsed: true, count: 0 });
    expect(screen.getByRole('button', { name: 'Status' })).toBeTruthy();
    cleanup();
    section({ collapsed: false, count: 3 });
    expect(screen.getByRole('button', { name: 'Status' })).toBeTruthy();
  });

  it('checks an option with Space, which the checkbox applies at once', async () => {
    const { onToggle, user } = section();
    await user.tab(); // header
    await user.tab(); // Todo
    await user.tab(); // Done
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Done' }));
    await user.keyboard(' ');
    expect(onToggle).toHaveBeenCalledWith('done');
  });

  it('checks an option by clicking its row', async () => {
    const { onToggle, user } = section();
    await user.click(screen.getByText('Todo'));
    expect(onToggle).toHaveBeenCalledWith('todo');
  });
});
