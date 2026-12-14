// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SignInInviteOnly } from './sign-in-invite-only';

describe('SignInInviteOnly', () => {
  afterEach(cleanup);

  it('says Thrustq is invite-only, without a reason, and leads back to the form', async () => {
    const onChangeEmail = vi.fn();
    render(<SignInInviteOnly email="ana@example.com" onChangeEmail={onChangeEmail} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Thrustq is invite-only for now' })).toBeTruthy();
    expect(screen.getByText('ana@example.com')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/account|allowlist|not found|doesn't exist/i);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(onChangeEmail).toHaveBeenCalledOnce();
  });
});
