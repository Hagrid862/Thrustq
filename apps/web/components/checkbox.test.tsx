// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Checkbox } from './checkbox';
import { Field } from './field';

describe('Checkbox', () => {
  afterEach(cleanup);

  it('is a checkbox named by its label and described by its description', () => {
    render(<Checkbox label="Todo" description="Not started yet" />);
    const control = screen.getByRole('checkbox', { name: 'Todo' });
    expect(control.getAttribute('aria-checked')).toBe('false');
    expect(control.getAttribute('aria-describedby')).toBe(screen.getByText('Not started yet').closest('[id]')?.id);
  });

  it('flips with Space and with a click on the label', async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    render(<Checkbox label="Todo" onCheckedChange={onCheckedChange} />);
    const control = screen.getByRole('checkbox', { name: 'Todo' });
    await user.tab();
    expect(document.activeElement).toBe(control);
    await user.keyboard(' ');
    expect(control.getAttribute('aria-checked')).toBe('true');
    await user.keyboard(' ');
    expect(control.getAttribute('aria-checked')).toBe('false');
    await user.click(screen.getByText('Todo'));
    expect(control.getAttribute('aria-checked')).toBe('true');
    expect(onCheckedChange.mock.calls.map(([checked]) => checked)).toEqual([true, false, true]);
  });

  it('disabled: leaves the tab order and ignores clicks', async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    render(
      <>
        <Checkbox label="Todo" disabled onCheckedChange={onCheckedChange} />
        <button type="button">After</button>
      </>,
    );
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }));
    await user.click(screen.getByText('Todo'));
    expect(onCheckedChange).not.toHaveBeenCalled();
  });

  it('takes its name, description and state from a `Field` around it', () => {
    render(
      <Field label="Field name" error="Something is wrong" disabled>
        <Checkbox />
      </Field>,
    );
    const control = screen.getByRole('checkbox', { name: 'Field name' });
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(control.getAttribute('aria-describedby')).toBe(screen.getByText('Something is wrong').id);
    expect(control.hasAttribute('data-disabled')).toBe(true);
  });
});
