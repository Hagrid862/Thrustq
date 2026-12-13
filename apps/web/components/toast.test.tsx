// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Toast } from './toast';

describe('Toast', () => {
  afterEach(cleanup);

  it('shows a confirmation with a quiet, decorative check', () => {
    const { container } = render(<Toast text="Link copied" />);
    expect(screen.getByText('Link copied')).toBeDefined();
    const icon = container.querySelector('svg');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(icon?.classList.contains('tabler-icon-check')).toBe(true);
    expect(icon?.classList.contains('text-text-secondary')).toBe(true);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('marks a rollback with the alert triangle in the danger color', () => {
    const { container } = render(<Toast kind="rollback" text="Couldn’t save WEB-42: you no longer have access." />);
    const icon = container.querySelector('svg');
    expect(icon?.classList.contains('tabler-icon-alert-triangle')).toBe(true);
    expect(icon?.classList.contains('text-danger-text')).toBe(true);
  });

  it('offers the action as a small text button', async () => {
    const onClick = vi.fn();
    render(<Toast text="WEB-43 created" action={{ label: 'Open', onClick }} />);
    const button = screen.getByRole('button', { name: 'Open' });
    expect(button.classList.contains('h-button-sm')).toBe(true);
    await userEvent.setup().click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('describes the action by the sentence, so "Open" says what it opens', () => {
    render(<Toast text="WEB-43 created" action={{ label: 'Open', onClick: vi.fn() }} />);
    const described = screen.getByRole('button', { name: 'Open' }).getAttribute('aria-describedby');
    expect(document.getElementById(described ?? '')?.textContent).toBe('WEB-43 created');
  });
});
