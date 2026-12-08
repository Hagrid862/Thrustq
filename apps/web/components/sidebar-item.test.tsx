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
    expect(link.className).toContain('bg-surface-selected');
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

  it('indents projects under their team', () => {
    render(<SidebarItem label="Web" href="/acme/project/WEB" indent />);
    expect(screen.getByRole('link').className).toContain('pl-24');
  });
});
