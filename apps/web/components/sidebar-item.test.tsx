// @vitest-environment jsdom
import { IconSearch, IconUserCircle } from '@tabler/icons-react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SidebarItem } from './sidebar-item';

describe('SidebarItem', () => {
  afterEach(cleanup);

  it('links to a page and marks the current one', () => {
    render(<SidebarItem icon={IconUserCircle} label="My issues" href="/acme/my-issues" selected />);
    const link = screen.getByRole('link', { name: 'My issues' });
    expect(link.getAttribute('href')).toBe('/acme/my-issues');
    expect(link.getAttribute('aria-current')).toBe('page');
    expect(link.className).toContain('shadow-control');
    expect(link.className).toContain('font-medium');
  });

  it('is not current when not selected', () => {
    render(<SidebarItem icon={IconUserCircle} label="My issues" href="/acme/my-issues" />);
    expect(screen.getByRole('link').getAttribute('aria-current')).toBeNull();
  });

  it('is a button for an action', async () => {
    const onClick = vi.fn();
    render(<SidebarItem icon={IconSearch} label="Search issues…" trailing={<kbd>/</kbd>} onClick={onClick} />);
    await userEvent.setup().click(screen.getByRole('button', { name: /^Search issues…/ }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('stays focusable but does nothing while unavailable, and says why in a tooltip', async () => {
    const onClick = vi.fn();
    const user = userEvent.setup();
    render(<SidebarItem icon={IconSearch} label="Invite people" unavailable="Needs a connection" onClick={onClick} />);
    const button = screen.getByRole('button', { name: 'Invite people' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect((button as HTMLButtonElement).disabled).toBe(false);
    await user.tab();
    expect(document.activeElement).toBe(button);
    expect(await screen.findByRole('tooltip')).toHaveProperty('textContent', 'Needs a connection');
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('indents projects under their team', () => {
    render(<SidebarItem label="Web" href="/acme/project/WEB" indent />);
    expect(screen.getByRole('link').className).toContain('ml-16');
  });

  it('has no outline of its own when selected and keeps the 2 px inset ring for focus', () => {
    render(<SidebarItem label="Web" href="/acme/project/WEB" selected />);
    const className = screen.getByRole('link').className;
    expect(className).not.toMatch(/(^|\s)outline-(1|accent-focus|solid)(\s|$)/);
    expect(className).toContain('focus-visible:-outline-offset-2');
  });
});
