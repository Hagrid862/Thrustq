// @vitest-environment jsdom
import { IconFilter } from '@tabler/icons-react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from './button';
import { IconButton } from './icon-button';
import { Popover } from './popover';

function Panel() {
  return (
    <>
      <button type="button">Status</button>
      <button type="button">Priority</button>
    </>
  );
}

function Controlled() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Popover
        open={open}
        onOpenChange={setOpen}
        trigger={<IconButton icon={IconFilter} label="Filter" shortcut="search" />}
        label="Filters"
      >
        <Button onClick={() => setOpen(false)}>Show 3 issues</Button>
      </Popover>
      <span>{open ? 'open' : 'closed'}</span>
    </>
  );
}

describe('Popover', () => {
  afterEach(cleanup);

  it('opens from its trigger as a named dialog and closes on Esc, returning focus', async () => {
    const user = userEvent.setup();
    render(
      <Popover trigger={<Button>Filter</Button>} label="Filters" className="w-240 p-4">
        <Panel />
      </Popover>,
    );
    const trigger = screen.getByRole('button', { name: 'Filter' });
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await user.click(trigger);
    const popup = screen.getByRole('dialog', { name: 'Filters' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(popup.className).toContain('bg-surface-overlay');
    expect(popup.className).toContain('w-240');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Status' })));

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps Tab inside while open', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Popover trigger={<Button>Filter</Button>} label="Filters">
          <Panel />
        </Popover>
        <button type="button">Outside</button>
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Filter' }));
    const status = screen.getByRole('button', { name: 'Status' });
    await waitFor(() => expect(document.activeElement).toBe(status));
    const priority = screen.getByRole('button', { name: 'Priority' });
    await user.tab();
    expect(document.activeElement).toBe(priority);
    // Past the last element a focus guard sends focus back to the first one (Base UI moves it a frame later).
    await user.tab();
    await waitFor(() => expect(document.activeElement).toBe(status));
    await user.tab({ shift: true });
    await waitFor(() => expect(document.activeElement).toBe(priority));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('closes on a click outside', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Popover trigger={<Button>Filter</Button>} label="Filters">
          <Panel />
        </Popover>
        <p>Outside</p>
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Filter' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.click(screen.getByText('Outside'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('can be controlled and opened by an icon button with its tooltip', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    const trigger = screen.getByRole('button', { name: 'Filter' });
    await user.click(trigger);
    expect(screen.getByText('open')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show 3 issues' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('closed')).toBeTruthy();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-keyshortcuts')).toBe('/');
  });

  it('is a bottom sheet on phone web when asked, and still closes on Esc with focus back', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 767px)',
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const user = userEvent.setup();
    render(
      <Popover trigger={<Button>Display</Button>} label="Display options" className="w-320 p-16" sheet>
        <Panel />
      </Popover>,
    );
    const trigger = screen.getByRole('button', { name: 'Display' });
    await user.click(trigger);
    const sheet = screen.getByRole('dialog', { name: 'Display options' });
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(sheet.className).toContain('bottom-8');
    expect(sheet.className).not.toContain('w-320');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
    vi.unstubAllGlobals();
  });
});
