// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from './app-error';

describe('AppError', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('says what happened, in the heading and the document title', () => {
    document.title = 'Thrustq';
    const { unmount } = render(<AppError />);
    expect(screen.getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeDefined();
    expect(screen.getByText('Reload the page to try again.')).toBeDefined();
    expect(document.title).toBe('Something went wrong');
    unmount();
    expect(document.title).toBe('Thrustq');
  });

  it('reloads the page from the first button in the tab order', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    const user = userEvent.setup();
    render(<AppError />);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Reload' }));
    await user.keyboard('{Enter}');
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
