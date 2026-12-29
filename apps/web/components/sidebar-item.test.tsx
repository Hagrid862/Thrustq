// @vitest-environment jsdom
import { Sidebar, SidebarNav } from '@lurtia/lurt';
import { IconSearch, IconUserCircle } from '@tabler/icons-react';
import { cleanup, render as renderIn, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { description } from '../lib/testing/description';
import { CurrentFavorite, currentItem, SidebarItem } from './sidebar-item';

const render = (rows: ReactNode) =>
  renderIn(
    <Sidebar value={currentItem}>
      <SidebarNav>{rows}</SidebarNav>
    </Sidebar>,
  );

describe('SidebarItem', () => {
  afterEach(cleanup);

  it('links to a page and marks the current one', () => {
    render(<SidebarItem icon={IconUserCircle} label="My issues" href="/acme/my-issues" selected />);
    const link = screen.getByRole('link', { name: 'My issues' });
    expect(link.getAttribute('href')).toBe('/acme/my-issues');
    expect(link.getAttribute('aria-current')).toBe('page');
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

  it('stays focusable but does nothing while unavailable, and says why', async () => {
    const onClick = vi.fn();
    const user = userEvent.setup();
    render(<SidebarItem icon={IconSearch} label="Invite people" unavailable="Needs a connection" onClick={onClick} />);
    const button = screen.getByRole('button', { name: 'Invite people' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect((button as HTMLButtonElement).disabled).toBe(false);
    await user.tab();
    expect(document.activeElement).toBe(button);
    expect(description(button)).toBe('Needs a connection');
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('leaves the pill to the favorite of the same page, and marks both as current', () => {
    render(
      <CurrentFavorite value="/acme/project/WEB">
        <SidebarItem label="Web, favorite" href="/acme/project/WEB" selected favorite />
        <SidebarItem label="Web" href="/acme/project/WEB" selected />
      </CurrentFavorite>,
    );
    const [favorite, project] = screen.getAllByRole('link') as HTMLElement[];
    expect(favorite?.getAttribute('aria-current')).toBe('page');
    expect(project?.getAttribute('aria-current')).toBe('page');
    expect(favorite?.closest('li')?.hasAttribute('data-active')).toBe(true);
    expect(project?.closest('li')?.hasAttribute('data-active')).toBe(false);
    expect(project?.className).toContain('text-accent');
  });
});
