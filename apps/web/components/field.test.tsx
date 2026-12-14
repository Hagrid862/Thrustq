// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { Field, useFieldControl } from './field';
import { TextInput } from './text-input';
import { Textarea } from './textarea';

function Probe() {
  const props = useFieldControl({ id: 'own', 'aria-invalid': false as const });
  return <output data-testid="probe">{JSON.stringify(props)}</output>;
}

describe('Field', () => {
  afterEach(cleanup);

  it('names the control with its visible label and describes it with the hint', () => {
    render(
      <Field label="Team key" hint="Shown before issue numbers">
        <TextInput placeholder="WEB" />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Team key' });
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBe(screen.getByText('Shown before issue numbers').id);
  });

  it('in the error state replaces the hint with the message and marks the control invalid', () => {
    render(
      <Field label="Team key" hint="Shown before issue numbers" error="Use 2–5 letters">
        <TextInput defaultValue="W" />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Team key' });
    const message = screen.getByText('Use 2–5 letters');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(message.id);
    expect(message.classList.contains('text-danger-text')).toBe(true);
    expect(screen.queryByText('Shown before issue numbers')).toBeNull();
    expect(input.closest('span')?.classList.contains('has-aria-invalid:border-danger-text')).toBe(true);
  });

  it('keeps the control’s own description after the field message', () => {
    render(
      <Field label="Title" error="Add a title">
        <Textarea aria-describedby="extra" />
      </Field>,
    );
    const textarea = screen.getByRole('textbox', { name: 'Title' });
    expect(textarea.getAttribute('aria-describedby')).toBe(`${screen.getByText('Add a title').id} extra`);
    expect(textarea.getAttribute('aria-invalid')).toBe('true');
  });

  it('disables the control, takes it out of the tab order and dims the label', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Field label="Workspace" disabled>
          <TextInput defaultValue="Thrustq" />
        </Field>
        <button type="button">After</button>
      </>,
    );
    const input = screen.getByRole('textbox', { name: 'Workspace' });
    expect(input).toHaveProperty('disabled', true);
    expect(screen.getByText('Workspace').classList.contains('text-text-disabled')).toBe(true);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }));
  });

  it('uses the given id for the label', () => {
    render(
      <Field label="Email" id="email">
        <TextInput type="email" />
      </Field>,
    );
    expect(screen.getByRole('textbox', { name: 'Email' }).id).toBe('email');
  });

  it('leaves the props of a control outside a field unchanged', () => {
    render(<Probe />);
    expect(screen.getByTestId('probe').textContent).toBe('{"id":"own","aria-invalid":false}');
  });
});
