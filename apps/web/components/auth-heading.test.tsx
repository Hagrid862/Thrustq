// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthHeading } from './auth-heading';

describe('AuthHeading', () => {
  afterEach(cleanup);

  it('is the page title with its text', () => {
    render(<AuthHeading body="Enter your email.">Sign in</AuthHeading>);
    const heading = screen.getByRole('heading', { level: 1, name: 'Sign in' });
    expect(heading.className).toContain('text-issue-title');
    expect(screen.getByText('Enter your email.')).toBeTruthy();
    expect(document.activeElement).not.toBe(heading);
  });

  it('takes focus when a new step appears', () => {
    render(<AuthHeading focusOnMount>Check your email</AuthHeading>);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Check your email' }));
  });
});
