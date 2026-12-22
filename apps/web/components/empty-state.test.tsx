// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { EmptyState } from './empty-state';

describe('EmptyState', () => {
  afterEach(cleanup);

  it('offers Create issue in an empty project', async () => {
    const onCreateIssue = vi.fn();
    render(<EmptyState kind="project" onCreateIssue={onCreateIssue} />);
    expect(screen.getByText('No issues yet.')).toBeDefined();
    const button = screen.getByRole('button', { name: 'Create issue' });
    expect(button.getAttribute('aria-keyshortcuts')).toBe('C');
    await userEvent.setup().click(button);
    expect(onCreateIssue).toHaveBeenCalledTimes(1);
  });

  it('hints at Create issue and Create project on the first run', async () => {
    const onCreateIssue = vi.fn();
    const onCreateProject = vi.fn();
    render(<EmptyState kind="first-run" onCreateIssue={onCreateIssue} onCreateProject={onCreateProject} />);
    expect(screen.getByText('No issues yet.')).toBeDefined();
    const user = userEvent.setup();
    const issue = screen.getByRole('button', { name: 'Create issue' });
    expect(issue.getAttribute('aria-keyshortcuts')).toBe('C');
    await user.click(issue);
    await user.click(screen.getByRole('button', { name: 'Create project' }));
    expect(onCreateIssue).toHaveBeenCalledTimes(1);
    expect(onCreateProject).toHaveBeenCalledTimes(1);
  });

  it('says that nothing matches, which the list leaving the page does not', () => {
    resetAnnouncements();
    render(<EmptyState kind="no-results" onClearFilters={vi.fn()} />);
    expect(getAnnouncements().map((entry) => entry.text)).toEqual(['No issues match these filters.']);
    cleanup();
    resetAnnouncements();
    render(<EmptyState kind="project" onCreateIssue={vi.fn()} />);
    expect(getAnnouncements()).toEqual([]);
  });

  it('offers Clear filters when nothing matches', async () => {
    const onClearFilters = vi.fn();
    render(<EmptyState kind="no-results" onClearFilters={onClearFilters} />);
    expect(screen.getByText('No issues match these filters.')).toBeDefined();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  it('says a page is offline, with no action', () => {
    render(<EmptyState kind="offline" />);
    expect(screen.getByText("You're offline. This opens when you're back online.")).toBeDefined();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers Reload when a page could not be loaded', async () => {
    const onReload = vi.fn();
    render(<EmptyState kind="load-error" onReload={onReload} />);
    expect(screen.getByText("This couldn't be loaded.")).toBeDefined();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reload' }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['view-empty', 'No issues in this view.'],
    ['my-issues', 'Nothing assigned to you.'],
    ['no-team', "You're not in a team yet. Ask an owner to add you."],
  ] as const)('is only a sentence for %s', (kind, sentence) => {
    const { container } = render(<EmptyState kind={kind} />);
    expect(screen.getByText(sentence)).toBeDefined();
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('fills the content card, or what the filter bar leaves of it', () => {
    const { container, rerender } = render(<EmptyState kind="project" onCreateIssue={() => {}} />);
    expect((container.firstChild as HTMLElement).className).toContain('min-h-full');
    rerender(<EmptyState kind="no-results" onClearFilters={() => {}} />);
    expect((container.firstChild as HTMLElement).className).toContain('min-h-[calc(100%-var(--size-filter-bar))]');
    // The filter bar is 44 px on phones.
    expect((container.firstChild as HTMLElement).className).toContain('max-md:min-h-[calc(100%-44px)]');
  });
});
