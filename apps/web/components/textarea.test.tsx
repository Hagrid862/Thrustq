// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { Textarea } from './textarea';

describe('Textarea', () => {
  afterEach(cleanup);

  it('takes several lines of text', async () => {
    const user = userEvent.setup();
    render(<Textarea aria-label="Description" />);
    const textarea = screen.getByRole('textbox', { name: 'Description' });
    await user.type(textarea, 'First{Enter}Second');
    expect(textarea).toHaveProperty('value', 'First\nSecond');
    expect(textarea.classList.contains('border-b-border-input')).toBe(true);
  });

  it('error: the red edge follows aria-invalid', () => {
    render(<Textarea aria-label="Description" aria-invalid />);
    const textarea = screen.getByRole('textbox', { name: 'Description' });
    expect(textarea.getAttribute('aria-invalid')).toBe('true');
    expect(textarea.classList.contains('aria-invalid:border-danger-text')).toBe(true);
  });

  it('disabled: leaves the tab order and ignores typing', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Textarea aria-label="Description" disabled defaultValue="Locked" />
        <button type="button">After</button>
      </>,
    );
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }));
    const textarea = screen.getByRole('textbox', { name: 'Description' });
    await user.type(textarea, 'x');
    expect(textarea).toHaveProperty('value', 'Locked');
    expect(textarea.classList.contains('disabled:text-text-disabled')).toBe(true);
  });
});
