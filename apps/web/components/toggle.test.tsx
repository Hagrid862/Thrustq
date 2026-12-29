// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Toggle } from './toggle';

describe('Toggle', () => {
  afterEach(cleanup);

  it('is a switch named by its label and described by its description', () => {
    render(<Toggle label="Email notifications" description="A daily summary" />);
    const toggle = screen.getByRole('switch', { name: 'Email notifications' });
    expect(toggle).toHaveProperty('checked', false);
    expect(toggle.getAttribute('aria-describedby')).toBe(screen.getByText('A daily summary').id);
  });

  it('switches on and off with Space and with a click on the label', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Toggle label="Email notifications" onChange={onChange} />);
    const toggle = screen.getByRole('switch', { name: 'Email notifications' });
    await user.tab();
    expect(document.activeElement).toBe(toggle);
    await user.keyboard(' ');
    expect(toggle).toHaveProperty('checked', true);
    await user.keyboard(' ');
    expect(toggle).toHaveProperty('checked', false);
    await user.click(screen.getByText('Email notifications'));
    expect(toggle).toHaveProperty('checked', true);
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('shows on by the knob position, not only the color', () => {
    render(<Toggle label="Email notifications" defaultChecked />);
    const track = screen.getByRole('switch', { name: 'Email notifications' }).nextElementSibling as HTMLElement;
    expect(track.getAttribute('aria-hidden')).toBe('true');
    expect(track.classList.contains('peer-checked:after:translate-x-3')).toBe(true);
  });

  it('disabled: leaves the tab order and ignores Space and clicks', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Toggle label="Email notifications" disabled defaultChecked />
        <button type="button">After</button>
      </>,
    );
    const toggle = screen.getByRole('switch', { name: 'Email notifications' });
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }));
    await user.click(screen.getByText('Email notifications'));
    expect(toggle).toHaveProperty('checked', true);
  });
});
