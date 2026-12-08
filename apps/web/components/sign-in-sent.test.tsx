// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SignInSent } from './sign-in-sent';

describe('SignInSent', () => {
  afterEach(cleanup);

  it('names the address the email went to and how long it works', async () => {
    const onChangeEmail = vi.fn();
    render(<SignInSent email="ana@example.com" onChangeEmail={onChangeEmail} />);
    const heading = screen.getByRole('heading', { level: 1, name: 'Check your email' });
    expect(document.activeElement).toBe(heading);
    expect(document.body.textContent).toMatch(/sign-in link and code to ana@example\.com\. They work for 15 minutes/);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(onChangeEmail).toHaveBeenCalledOnce();
  });
});
