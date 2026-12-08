// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOOLTIP_DELAY, Tooltip } from './tooltip';

describe('Tooltip', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function setup() {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <>
        <button type="button">Before</button>
        <Tooltip label="Create issue" shortcut="create-issue">
          <button type="button" aria-label="Create issue" aria-keyshortcuts="C">
            +
          </button>
        </Tooltip>
      </>,
    );
    return { user, button: screen.getByRole('button', { name: 'Create issue' }) };
  }

  it('shows after 400 ms of hover, with the label and the keycap', async () => {
    const { user, button } = setup();
    await user.hover(button);
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY - 50));
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => vi.advanceTimersByTime(100));
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.textContent).toBe('Create issueC');
    expect(tooltip.querySelector('kbd')?.getAttribute('aria-hidden')).toBe('true');
    expect(button.getAttribute('aria-describedby')).toBe(tooltip.id);
  });

  it('hides when the pointer leaves', async () => {
    const { user, button } = setup();
    await user.hover(button);
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY));
    expect(screen.getByRole('tooltip')).toBeTruthy();
    await user.unhover(button);
    await user.hover(screen.getByRole('button', { name: 'Before' }));
    act(() => vi.advanceTimersByTime(500));
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBeNull();
  });

  it('shows at once on keyboard focus and hides on Esc', async () => {
    const { user, button } = setup();
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole('tooltip').textContent).toContain('Create issue');
    await user.keyboard('{Escape}');
    act(() => vi.advanceTimersByTime(500));
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});
