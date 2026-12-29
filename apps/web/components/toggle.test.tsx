// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Field } from './field';
import { Toggle } from './toggle';

describe('Toggle', () => {
  afterEach(cleanup);

  it('is a switch named by its label and described by its description', () => {
    render(<Toggle label="Email notifications" description="A daily summary" />);
    const control = screen.getByRole('switch', { name: 'Email notifications' });
    expect(control.getAttribute('aria-checked')).toBe('false');
    expect(control.getAttribute('aria-describedby')).toBe(screen.getByText('A daily summary').closest('[id]')?.id);
  });

  it('flips with Space and with a click on the label', async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    render(<Toggle label="Email notifications" onCheckedChange={onCheckedChange} />);
    const control = screen.getByRole('switch', { name: 'Email notifications' });
    await user.tab();
    expect(document.activeElement).toBe(control);
    await user.keyboard(' ');
    expect(control.getAttribute('aria-checked')).toBe('true');
    await user.keyboard(' ');
    expect(control.getAttribute('aria-checked')).toBe('false');
    await user.click(screen.getByText('Email notifications'));
    expect(control.getAttribute('aria-checked')).toBe('true');
    expect(onCheckedChange.mock.calls.map(([checked]) => checked)).toEqual([true, false, true]);
  });

  it('disabled: leaves the tab order and ignores clicks', async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    render(
      <>
        <Toggle label="Email notifications" disabled onCheckedChange={onCheckedChange} />
        <button type="button">After</button>
      </>,
    );
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }));
    await user.click(screen.getByText('Email notifications'));
    expect(onCheckedChange).not.toHaveBeenCalled();
  });

  it('takes its name, description and state from a `Field` around it', () => {
    render(
      <Field label="Field name" error="Something is wrong" disabled>
        <Toggle />
      </Field>,
    );
    const control = screen.getByRole('switch', { name: 'Field name' });
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(control.getAttribute('aria-describedby')).toBe(screen.getByText('Something is wrong').id);
    expect(control.hasAttribute('data-disabled')).toBe(true);
  });
});
