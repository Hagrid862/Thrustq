// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sidebar } from './sidebar';

const navigation = vi.hoisted(() => ({ pathname: '/acme/my-issues' }));
vi.mock('next/navigation', () => ({ usePathname: () => navigation.pathname }));

describe('Sidebar', () => {
  afterEach(cleanup);

  it('is the navigation landmark with the frame of the sidebar', () => {
    render(<Sidebar workspace="acme" />);
    const nav = screen.getByRole('navigation', { name: 'Sidebar' });
    expect(within(nav).getByRole('button', { name: 'acme' })).toBeDefined();
    expect(within(nav).getByRole('button', { name: 'Create issue' }).getAttribute('aria-keyshortcuts')).toBe('C');
    expect(within(nav).getByRole('button', { name: /^Search issues…/ })).toBeDefined();
    expect(within(nav).getByRole('heading', { level: 2, name: 'Teams' })).toBeDefined();
    expect(within(nav).getByRole('button', { name: 'Invite people' })).toBeDefined();
  });

  it('links My issues in the workspace and marks it on its page', () => {
    render(<Sidebar workspace="acme" />);
    const link = screen.getByRole('link', { name: 'My issues' });
    expect(link.getAttribute('href')).toBe('/acme/my-issues');
    expect(link.getAttribute('aria-current')).toBe('page');
  });

  it('keeps a project selected on its settings page', () => {
    navigation.pathname = '/acme/project/PRJ/settings';
    render(<Sidebar workspace="acme" />);
    expect(screen.getByRole('link', { name: 'Project' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'My issues' }).getAttribute('aria-current')).toBeNull();
  });
});
