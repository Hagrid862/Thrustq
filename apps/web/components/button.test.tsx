// @vitest-environment jsdom
import { IconPlus } from '@tabler/icons-react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button, type ButtonVariant } from './button';

describe('Button', () => {
  afterEach(cleanup);

  it('is a secondary 28 px button that does not submit forms by default', () => {
    render(<Button>Filter</Button>);
    const button = screen.getByRole('button', { name: 'Filter' });
    expect(button.getAttribute('type')).toBe('button');
    expect(button.classList.contains('h-button')).toBe(true);
    expect(button.classList.contains('border-border-strong')).toBe(true);
  });

  it.each<[ButtonVariant, string]>([
    ['primary', 'bg-accent-button'],
    ['secondary', 'border-border-strong'],
    ['text', 'hover:bg-surface-hover'],
    ['danger', 'bg-danger-button'],
    ['danger-text', 'text-danger-text'],
  ])('draws the %s variant', (variant, token) => {
    render(<Button variant={variant}>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' }).classList.contains(token)).toBe(true);
  });

  it('has a small size', () => {
    render(<Button size="small">Clear filters</Button>);
    expect(screen.getByRole('button').classList.contains('h-button-sm')).toBe(true);
  });

  it('draws the leading icon hidden from assistive tech', () => {
    render(<Button icon={IconPlus}>Add sub-issue</Button>);
    const button = screen.getByRole('button', { name: 'Add sub-issue' });
    expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows the shortcut as decorative text and exposes it as aria-keyshortcuts', () => {
    render(
      <Button variant="primary" shortcut="create-issue">
        Create issue
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Create issue' });
    expect(button.getAttribute('aria-keyshortcuts')).toBe('C');
    const hint = button.querySelector('[data-shortcut-hint]');
    expect(hint?.getAttribute('data-shortcut-hint')).toBe('C');
    expect(hint?.getAttribute('aria-hidden')).toBe('true');
    // The hint is not text content: the visible text is the label, so the name starts with it (WCAG 2.5.3).
    expect(button.textContent).toBe('Create issue');
  });

  it('writes a ⌘ / Ctrl shortcut from the registry, for both platforms until it knows', () => {
    render(<Button shortcut="command-menu">Search</Button>);
    const button = screen.getByRole('button', { name: 'Search' });
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Meta+K Control+K');
    expect(button.querySelector('[data-shortcut-hint]')?.getAttribute('data-shortcut-hint')).toBe('Ctrl K');
  });

  it('activates with Enter and Space', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save' }));
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('leaves the tab order when disabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button variant="primary" disabled onClick={onClick}>
        Comment
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Comment' });
    await user.tab();
    expect(document.activeElement).not.toBe(button);
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(button.classList.contains('text-text-disabled')).toBe(true);
    expect(button.classList.contains('bg-accent-button')).toBe(false);
  });

  it('stays focusable with aria-disabled but does nothing and submits nothing', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit" aria-disabled onClick={onClick}>
          Create label
        </Button>
      </form>,
    );
    const button = screen.getByRole('button', { name: 'Create label' });
    await user.tab();
    expect(document.activeElement).toBe(button);
    await user.keyboard('{Enter}');
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(button.getAttribute('aria-disabled')).toBe('true');
  });

  it('keeps an aria-disabled click from a clickable ancestor', async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: a clickable row, like an issue row
      // biome-ignore lint/a11y/useKeyWithClickEvents: the test needs only the click
      <div onClick={onRowClick}>
        <Button aria-disabled onClick={vi.fn()}>
          Archive
        </Button>
      </div>,
    );
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    expect(onRowClick).not.toHaveBeenCalled();
  });
});
