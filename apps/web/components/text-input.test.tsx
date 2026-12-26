// @vitest-environment jsdom
import { IconAt } from '@tabler/icons-react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TextInput } from './text-input';

describe('TextInput', () => {
  afterEach(cleanup);

  it('is a 32 px text input with one field edge all round on the field fill', () => {
    render(<TextInput aria-label="Issue title" placeholder="Issue title" />);
    const input = screen.getByRole('textbox', { name: 'Issue title' });
    const box = input.parentElement as HTMLElement;
    expect(input.getAttribute('type')).toBe('text');
    expect(box.classList.contains('h-input')).toBe(true);
    expect(box.classList.contains('border-border-input')).toBe(true);
    expect(box.classList.contains('bg-surface-field')).toBe(true);
    // Hover strengthens the edge only; the fill never changes.
    expect(box.className).toContain('hover:border-text-tertiary');
    expect(box.className).not.toContain('hover:bg-');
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
    const box = input.parentElement as HTMLElement;
    expect(box.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const keycap = box.querySelector('kbd') as HTMLElement;
    expect(keycap.textContent).toBe('/');
    expect(keycap.getAttribute('aria-hidden')).toBe('true');
    // Shown only while empty and unfocused.
    expect(keycap.className).toContain('peer-placeholder-shown:peer-enabled:peer-not-focus:inline-flex');
  });

  it('shows a leading icon on a text input when given one', () => {
    render(<TextInput type="email" aria-label="Email" icon={IconAt} />);
    const input = screen.getByRole('textbox', { name: 'Email' });
    expect(input.parentElement?.querySelectorAll('svg')).toHaveLength(1);
  });

  it('disabled: leaves the tab order, ignores typing and draws the default line', async () => {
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
    expect(input.parentElement?.className).toContain('has-disabled:border-border-default');
  });

  it('draws the focus ring on the box, on its edge', () => {
    render(<TextInput aria-label="Issue title" />);
    const input = screen.getByRole('textbox', { name: 'Issue title' });
    expect(input.classList.contains('focus-visible:outline-none')).toBe(true);
    expect(
      input.parentElement?.classList.contains('has-[input:focus-visible,textarea:focus-visible]:-outline-offset-1'),
    ).toBe(true);
  });

  it('passes native attributes and ref to the input and className to the box', () => {
    const ref = { current: null as HTMLInputElement | null };
    render(<TextInput ref={ref} aria-label="Name" name="name" required className="w-sidebar" />);
    const input = screen.getByRole('textbox', { name: 'Name' });
    expect(ref.current).toBe(input);
    expect(input.getAttribute('name')).toBe('name');
    expect(input).toHaveProperty('required', true);
    expect(input.parentElement?.classList.contains('w-sidebar')).toBe(true);
  });
});
