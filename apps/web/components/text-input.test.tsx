// @vitest-environment jsdom
import { IconAt } from '@tabler/icons-react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TextInput } from './text-input';

describe('TextInput', () => {
  afterEach(cleanup);

  it('is a text input of the library’s field, 40 px high', () => {
    render(<TextInput aria-label="Issue title" placeholder="Issue title" />);
    const input = screen.getByRole('textbox', { name: 'Issue title' });
    expect(input.getAttribute('type')).toBe('text');
    expect(input.closest('.h-10')).not.toBeNull();
  });

  it('types and reports changes', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<TextInput aria-label="Issue title" onChange={onChange} />);
    await user.type(screen.getByRole('textbox', { name: 'Issue title' }), 'Fix login');
    expect(screen.getByRole('textbox', { name: 'Issue title' })).toHaveProperty('value', 'Fix login');
    expect(onChange).toHaveBeenCalledTimes(9);
  });

  it('search: a searchbox with the search icon, the default placeholder and the shortcut keycap', () => {
    render(<TextInput type="search" aria-label="Search issues" shortcut="search" />);
    const input = screen.getByRole('searchbox', { name: 'Search issues' });
    expect(input.getAttribute('placeholder')).toBe('Search issues…');
    expect(input.getAttribute('aria-keyshortcuts')).toBe('/');
    const keycap = document.querySelector('kbd') as HTMLElement;
    expect(keycap.textContent).toContain('/');
  });

  it('shows a leading icon on a text input when given one', () => {
    render(<TextInput type="email" aria-label="Email" icon={IconAt} />);
    expect(document.querySelectorAll('svg')).toHaveLength(1);
  });

  it('disabled: leaves the tab order and ignores typing', async () => {
    const user = userEvent.setup();
    render(
      <>
        <TextInput aria-label="Issue title" disabled defaultValue="Locked" />
        <button type="button">After</button>
      </>,
    );
    const input = screen.getByRole('textbox', { name: 'Issue title' });
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }));
    await user.type(input, 'x');
    expect(input).toHaveProperty('value', 'Locked');
  });

  it('passes native attributes and ref to the input and className to the box', () => {
    const ref = { current: null as HTMLInputElement | null };
    render(<TextInput ref={ref} aria-label="Name" name="name" required className="w-sidebar" />);
    const input = screen.getByRole('textbox', { name: 'Name' });
    expect(ref.current).toBe(input);
    expect(input.getAttribute('name')).toBe('name');
    expect(input).toHaveProperty('required', true);
    expect(input.closest('.w-sidebar')).not.toBeNull();
  });
});
