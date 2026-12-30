// @vitest-environment jsdom
import { Dialog } from '@base-ui/react/dialog';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearToasts, dismissToast, TOAST_OUT_MS, toast } from '../lib/toast';
import { ToastViewport } from './toast-viewport';

const rollback = 'Couldn’t save WEB-42: you no longer have access.';

function raise(...args: Parameters<typeof toast>) {
  let id = '';
  act(() => {
    id = toast(...args);
  });
  return id;
}
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const announcements = (role: 'status' | 'alert') =>
  [...screen.getByRole(role).children].map((child) => child.textContent);
const shown = () => screen.queryAllByRole('listitem').map((item) => item.textContent);

describe('ToastViewport announcements', () => {
  afterEach(() => {
    cleanup();
    clearToasts();
  });

  it('has empty live regions before any toast, and no notification landmark', () => {
    render(<ToastViewport />);
    expect(announcements('status')).toEqual([]);
    expect(announcements('alert')).toEqual([]);
    expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull();
  });

  it('keeps both regions out of the hiding a modal dialog does around itself', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Dialog.Root modal>
          <Dialog.Trigger>Open</Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Popup>Delete webhook?</Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
        <p>Behind the dialog</p>
        <ToastViewport />
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await screen.findByRole('dialog');
    const hidden = (element: Element) => element.closest('[aria-hidden="true"], [inert]') !== null;
    await waitFor(() => expect(hidden(screen.getByText('Behind the dialog'))).toBe(true));
    for (const role of ['status', 'alert'] as const) {
      const region = screen.getByRole(role, { hidden: true });
      expect(region.getAttribute('aria-live')).toBe(role === 'status' ? 'polite' : 'assertive');
      expect(hidden(region)).toBe(false);
    }
  });

  it('announces a confirmation politely, with the text that is shown', () => {
    render(<ToastViewport />);
    raise('Link copied');
    expect(announcements('status')).toEqual(['Link copied']);
    expect(announcements('alert')).toEqual([]);
    const region = screen.getByRole('region', { name: 'Notifications' });
    expect(within(region).getByText('Link copied')).toBeDefined();
  });

  it('adds each toast to the region, so none that arrive together is lost', () => {
    render(<ToastViewport />);
    act(() => {
      toast('Link copied');
      toast('Prompt copied');
    });
    expect(announcements('status')).toEqual(['Link copied', 'Prompt copied']);
    expect(screen.getByRole('status').getAttribute('aria-atomic')).toBe('false');
  });

  it('announces a rollback with nothing to do politely', () => {
    render(<ToastViewport />);
    raise(rollback, { kind: 'rollback' });
    expect(announcements('status')).toEqual([rollback]);
    expect(announcements('alert')).toEqual([]);
  });

  it('interrupts only for a rollback that needs action', () => {
    render(<ToastViewport />);
    raise(rollback, { kind: 'rollback', action: { label: 'Open', onClick: () => {} } });
    raise('WEB-43 created', { action: { label: 'Open', onClick: () => {} } });
    expect(announcements('alert')).toEqual([rollback]);
    expect(announcements('status')).toEqual(['WEB-43 created']);
  });

  it('shows and announces a toast raised before it mounted', () => {
    toast('Link copied');
    render(<ToastViewport />);
    expect(announcements('status')).toEqual(['Link copied']);
    expect(shown()).toEqual(['Link copied']);
  });
});

describe('ToastViewport stack and timing', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    clearToasts();
    vi.useRealTimers();
  });

  it('shows the newest on top, at most three', () => {
    render(<ToastViewport />);
    for (const text of ['one', 'two', 'three', 'four']) raise(text);
    expect(shown()).toEqual(['four', 'three', 'two']);
  });

  it('keeps a toast for 4 s, then fades it out', () => {
    render(<ToastViewport />);
    raise('Link copied');
    pass(3999);
    expect(screen.getByRole('listitem').hasAttribute('inert')).toBe(false);
    pass(1);
    expect(screen.getByRole('listitem').hasAttribute('inert')).toBe(true);
    pass(TOAST_OUT_MS);
    expect(shown()).toEqual([]);
    expect(announcements('status')).toEqual([]);
  });

  it('keeps a toast with an action for 6 s', () => {
    render(<ToastViewport />);
    raise('WEB-43 created', { action: { label: 'Open', onClick: () => {} } });
    pass(5999);
    expect(screen.getByRole('listitem').hasAttribute('inert')).toBe(false);
    pass(1);
    expect(screen.getByRole('listitem').hasAttribute('inert')).toBe(true);
  });

  it('stops the time of the whole stack while hovered, and goes on with what was left', () => {
    render(<ToastViewport />);
    raise('one');
    pass(3000);
    raise('two');
    fireEvent.pointerEnter(screen.getByRole('region', { name: 'Notifications' }));
    pass(60_000);
    expect(shown()).toEqual(['two', 'one']);
    fireEvent.pointerLeave(screen.getByRole('region', { name: 'Notifications' }));
    pass(1000 + TOAST_OUT_MS);
    expect(shown()).toEqual(['two']);
    pass(3000);
    expect(shown()).toEqual([]);
  });

  it('stops the time while focus is on a toast', () => {
    render(<ToastViewport />);
    raise('WEB-43 created', { action: { label: 'Open', onClick: () => {} } });
    const button = screen.getByRole('button', { name: 'Open' });
    act(() => button.focus());
    pass(60_000);
    expect(shown()).toHaveLength(1);
    act(() => button.blur());
    pass(6000 + TOAST_OUT_MS);
    expect(shown()).toEqual([]);
  });

  it('does not stay paused when a newer toast pushes out the focused one', () => {
    render(
      <>
        <button type="button">Create issue</button>
        <ToastViewport />
      </>,
    );
    const trigger = screen.getByRole('button', { name: 'Create issue' });
    raise('one', { action: { label: 'Open', onClick: () => {} } });
    raise('two');
    raise('three');
    act(() => trigger.focus());
    act(() => screen.getByRole('button', { name: 'Open' }).focus());
    raise('four');
    expect(document.activeElement).toBe(trigger);
    pass(4000 + TOAST_OUT_MS);
    expect(shown()).toEqual([]);
  });

  it('does not stay paused after the hovered stack emptied', () => {
    render(<ToastViewport />);
    const id = raise('one');
    fireEvent.pointerEnter(screen.getByRole('region', { name: 'Notifications' }));
    act(() => dismissToast(id));
    pass(TOAST_OUT_MS);
    raise('two');
    pass(4000 + TOAST_OUT_MS);
    expect(shown()).toEqual([]);
  });
});

describe('ToastViewport keyboard and action', () => {
  afterEach(() => {
    cleanup();
    clearToasts();
  });

  const withTrigger = () =>
    render(
      <>
        <button type="button">Create issue</button>
        <ToastViewport />
      </>,
    );

  it('reaches the action with Tab, runs it, dismisses the toast and gives focus back', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    withTrigger();
    await user.tab();
    raise('WEB-43 created', { action: { label: 'Open', onClick } });
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open' }));
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Create issue' }));
    await vi.waitFor(() => expect(shown()).toEqual([]));
  });

  it('leaves focus where the action put it', async () => {
    const user = userEvent.setup();
    withTrigger();
    render(<input aria-label="Issue title" />);
    raise('WEB-43 created', {
      action: { label: 'Open', onClick: () => screen.getByRole('textbox', { name: 'Issue title' }).focus() },
    });
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Issue title' }));
  });

  it('dismisses the focused toast with Esc, without letting Esc go further', async () => {
    const user = userEvent.setup();
    const onKeyDown = vi.fn();
    document.addEventListener('keydown', onKeyDown);
    withTrigger();
    await user.tab();
    raise('WEB-43 created', { action: { label: 'Open', onClick: () => {} } });
    await user.tab();
    onKeyDown.mockClear();
    await user.keyboard('{Escape}');
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Create issue' }));
    await vi.waitFor(() => expect(shown()).toEqual([]));
    document.removeEventListener('keydown', onKeyDown);
  });

  it('gives focus back when the focused toast is dismissed from code', async () => {
    const user = userEvent.setup();
    withTrigger();
    await user.tab();
    const id = raise('WEB-43 created', { action: { label: 'Open', onClick: () => {} } });
    await user.tab();
    act(() => dismissToast(id));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Create issue' }));
  });
});
