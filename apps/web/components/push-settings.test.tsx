// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disablePush, enablePush, pushState } from '../lib/push/push';
import { isChecked } from '../lib/testing/checked';
import { toast } from '../lib/toast';
import { PushSettings } from './push-settings';

// #704: the switch for web push in the browser in use.
vi.mock('../lib/push/push', () => ({ pushState: vi.fn(), enablePush: vi.fn(), disablePush: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));

const toggle = () => screen.findByRole('switch', { name: 'Push notifications' });

const checked = (field: HTMLElement) => isChecked(field);

describe('PushSettings', () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.mocked(pushState).mockReset();
    vi.mocked(enablePush).mockReset();
    vi.mocked(disablePush).mockReset();
  });

  it('shows nothing when the server has no web push', async () => {
    vi.mocked(pushState).mockResolvedValue({ status: 'hidden', key: null });
    const { container } = render(<PushSettings userId="u1" />);
    await waitFor(() => expect(pushState).toHaveBeenCalledWith('u1'));
    expect(container.innerHTML).toBe('');
  });

  it('turns push on and off with the keyboard', async () => {
    vi.mocked(pushState).mockResolvedValue({ status: 'off', key: 'KEY' });
    vi.mocked(enablePush).mockResolvedValue('on');
    render(<PushSettings userId="u1" />);
    const field = await toggle();
    expect(checked(field)).toBe(false);
    field.focus();
    await userEvent.keyboard(' ');
    expect(enablePush).toHaveBeenCalledWith('u1', 'KEY');
    await waitFor(() => expect(checked(field)).toBe(true));
    await userEvent.keyboard(' ');
    expect(disablePush).toHaveBeenCalled();
    await waitFor(() => expect(checked(field)).toBe(false));
  });

  it('says so when the person refuses, or the browser cannot', async () => {
    vi.mocked(pushState).mockResolvedValue({ status: 'off', key: 'KEY' });
    vi.mocked(enablePush).mockResolvedValue('blocked');
    const view = render(<PushSettings userId="u1" />);
    await userEvent.click(await toggle());
    await screen.findByText(/blocked for this site/);
    expect(screen.queryByRole('switch')).toBeNull();
    view.unmount();

    vi.mocked(pushState).mockResolvedValue({ status: 'unsupported', key: 'KEY' });
    render(<PushSettings userId="u1" />);
    await screen.findByText(/add Thrustq to the Home Screen/);
  });

  it('keeps the switch as it was when it cannot be turned on', async () => {
    vi.mocked(pushState).mockResolvedValue({ status: 'off', key: 'KEY' });
    vi.mocked(enablePush).mockRejectedValue(new Error('no'));
    render(<PushSettings userId="u1" />);
    const field = await toggle();
    await userEvent.click(field);
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(checked(field)).toBe(false);
  });
});
