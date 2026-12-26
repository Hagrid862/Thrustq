// @vitest-environment jsdom
import { IconDots, IconPlus } from '@tabler/icons-react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IconButton } from './icon-button';

describe('IconButton', () => {
  afterEach(cleanup);

  it('is named by its label and draws a decorative 16 px icon in a 28 px square', () => {
    render(<IconButton icon={IconDots} label="More" />);
    const button = screen.getByRole('button', { name: 'More' });
    expect(button.classList.contains('size-button')).toBe(true);
    const svg = button.querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('16');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
  });

  it('has the primary variant and the small size', () => {
    render(<IconButton icon={IconPlus} label="Create issue" variant="primary" size="small" aria-keyshortcuts="C" />);
    const button = screen.getByRole('button', { name: 'Create issue' });
    // The accent is on the icon of a raised neutral button, not on its fill.
    expect(button.classList.contains('text-accent-text')).toBe(true);
    expect(button.classList.contains('shadow-control')).toBe(true);
    expect(button.classList.contains('bg-accent-button')).toBe(false);
    expect(button.classList.contains('size-button-sm')).toBe(true);
    expect(button.getAttribute('aria-keyshortcuts')).toBe('C');
  });

  it('shows its label and shortcut in a tooltip on keyboard focus', async () => {
    const user = userEvent.setup();
    render(<IconButton icon={IconPlus} label="Create issue" shortcut="create-issue" />);
    await user.tab();
    const button = screen.getByRole('button', { name: 'Create issue' });
    expect(button.getAttribute('aria-keyshortcuts')).toBe('C');
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.textContent).toBe('Create issueC');
    expect(button.getAttribute('aria-describedby')).toBe(tooltip.id);
  });

  it('gives the reason in the tooltip while aria-disabled', async () => {
    const user = userEvent.setup();
    render(<IconButton icon={IconPlus} label="Create issue" aria-disabled tooltip="Needs a connection" />);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Create issue' })).toBe(document.activeElement);
    expect(screen.getByRole('tooltip').textContent).toBe('Needs a connection');
  });

  it('activates from the keyboard', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<IconButton icon={IconDots} label="More" onClick={onClick} />);
    await user.tab();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('ignores clicks while disabled or aria-disabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <>
        <IconButton icon={IconDots} label="More" disabled onClick={onClick} />
        <IconButton icon={IconPlus} label="Create issue" aria-disabled onClick={onClick} />
      </>,
    );
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Create issue' }));
    await user.click(screen.getByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('button', { name: 'Create issue' }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('keeps an aria-disabled click from a clickable ancestor', async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: a clickable row, like an issue row
      // biome-ignore lint/a11y/useKeyWithClickEvents: the test needs only the click
      <div onClick={onRowClick}>
        <IconButton icon={IconDots} label="More" aria-disabled onClick={vi.fn()} />
      </div>,
    );
    await user.click(screen.getByRole('button', { name: 'More' }));
    expect(onRowClick).not.toHaveBeenCalled();
  });
});
