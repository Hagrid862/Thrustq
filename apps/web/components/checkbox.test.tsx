// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Checkbox } from './checkbox';

describe('Checkbox', () => {
  afterEach(cleanup);

  it('is named by its label and described by its description', () => {
    render(<Checkbox label="Todo" description="Not started yet" />);
    const checkbox = screen.getByRole('checkbox', { name: 'Todo' });
    expect(checkbox).toHaveProperty('checked', false);
    expect(checkbox.getAttribute('aria-describedby')).toBe(screen.getByText('Not started yet').id);
  });

  it('toggles with Space and with a click on the label', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Checkbox label="Todo" onChange={onChange} />);
    const checkbox = screen.getByRole('checkbox', { name: 'Todo' });
    await user.tab();
    expect(document.activeElement).toBe(checkbox);
    await user.keyboard(' ');
    expect(checkbox).toHaveProperty('checked', true);
    await user.keyboard(' ');
    expect(checkbox).toHaveProperty('checked', false);
    await user.click(screen.getByText('Todo'));
    expect(checkbox).toHaveProperty('checked', true);
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('shows checked with the check icon, not color alone', () => {
    render(<Checkbox label="Done" defaultChecked />);
    const checkbox = screen.getByRole('checkbox', { name: 'Done' });
    const icon = checkbox.parentElement?.querySelector('svg');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(icon?.classList.contains('peer-checked:visible')).toBe(true);
    expect(checkbox.classList.contains('checked:bg-accent-button')).toBe(true);
  });

  it('disabled: leaves the tab order and ignores Space and clicks', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Checkbox label="Todo" disabled />
        <button type="button">After</button>
      </>,
    );
    const checkbox = screen.getByRole('checkbox', { name: 'Todo' });
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }));
    await user.click(screen.getByText('Todo'));
    expect(checkbox).toHaveProperty('checked', false);
    expect(screen.getByText('Todo').classList.contains('group-has-disabled:text-text-disabled')).toBe(true);
  });

  it('error: aria-invalid turns the edge red and keeps a passed description', () => {
    render(<Checkbox label="I understand" aria-invalid aria-describedby="terms-error" />);
    const checkbox = screen.getByRole('checkbox', { name: 'I understand' });
    expect(checkbox.getAttribute('aria-invalid')).toBe('true');
    expect(checkbox.getAttribute('aria-describedby')).toBe('terms-error');
    expect(checkbox.classList.contains('aria-invalid:border-danger-text')).toBe(true);
  });

  it('passes the ref, name and value to the input and className to the label', () => {
    const ref = { current: null as HTMLInputElement | null };
    render(<Checkbox ref={ref} label="Todo" name="status" value="todo" className="w-full" />);
    const checkbox = screen.getByRole('checkbox', { name: 'Todo' });
    expect(ref.current).toBe(checkbox);
    expect(checkbox.getAttribute('value')).toBe('todo');
    expect(checkbox.closest('div')?.classList.contains('w-full')).toBe(true);
  });
});
