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

  it('leaves the page to its favorite: one row is current, also when the other is a section around it', () => {
    render(
      <CurrentFavorite value>
        <SidebarItem label="Documents" href="/acme/documents" selected />
        <SidebarItem label="Spec" href="/acme/documents/d1" selected favorite />
      </CurrentFavorite>,
    );
    const [section, favorite] = screen.getAllByRole('link') as HTMLElement[];
    expect(favorite?.getAttribute('aria-current')).toBe('page');
    expect(favorite?.closest('li')?.hasAttribute('data-active')).toBe(true);
    // Nothing of the current row's look is left on the other: not its color, which needs the pill under it.
    expect(section?.getAttribute('aria-current')).toBeNull();
    expect(section?.closest('li')?.hasAttribute('data-active')).toBe(false);
    expect(section?.classList.contains('text-on-accent')).toBe(false);
    expect(section?.classList.contains('text-accent')).toBe(false);
  });

  it('turns an icon of its own color into the pill’s color while current', () => {
    render(
      <>
        <SidebarItem icon={IconSearch} iconClassName="text-label-blue" label="Web" href="/acme/project/WEB" />
        <SidebarItem icon={IconSearch} iconClassName="text-label-blue" label="API" href="/acme/project/API" selected />
      </>,
    );
    const [web, apiRow] = screen.getAllByRole('link').map((link) => link.querySelector('svg')?.classList);
    expect(web?.contains('motion-row-icon')).toBe(true);
    expect(web?.contains('text-label-blue')).toBe(true);
    expect(apiRow?.contains('motion-row-icon')).toBe(true);
    expect(apiRow?.contains('text-on-accent')).toBe(true);
    expect(apiRow?.contains('text-label-blue')).toBe(false);
  });
});
