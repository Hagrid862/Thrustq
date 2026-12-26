// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorPage } from './error-page';

describe('ErrorPage', () => {
  afterEach(cleanup);

  it('is the one Not found page for a missing page and for no access', async () => {
    render(<ErrorPage kind="not-found" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Not found' })).toBeDefined();
    expect(screen.getByText("This page doesn't exist, or you don't have access to it.")).toBeDefined();
    const link = screen.getByRole('link', { name: 'Go to My issues' });
    expect(link.getAttribute('href')).toBe('/');
    await userEvent.setup().tab();
    expect(document.activeElement).toBe(link);
  });

  it('can send Go to My issues elsewhere', () => {
    render(<ErrorPage kind="not-found" myIssuesHref="/acme" />);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/acme');
  });

  it('offers a new link when the old one expired', async () => {
    const onSendNewLink = vi.fn();
    render(<ErrorPage kind="link-expired" onSendNewLink={onSendNewLink} />);
    expect(screen.getByText('This link has expired, send a new one.')).toBeDefined();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(onSendNewLink).toHaveBeenCalledTimes(1);
  });

  it('has no action on invite-only', () => {
    render(<ErrorPage kind="invite-only" />);
    expect(screen.getByText('Thrustq is invite-only for now. Ask someone to invite you.')).toBeDefined();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('is a block up to 480 wide, padded 48 and 24 like the empty states, so the not-found sentence fits one line', () => {
    const { container } = render(<ErrorPage kind="not-found" />);
    const root = container.firstChild as HTMLElement;
    expect(root.className).toContain('max-w-480');
    expect(root.className).toContain('py-48');
    expect(root.className).toContain('px-24');
  });
});
