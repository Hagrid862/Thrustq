// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthLayout } from './auth-layout';

describe('AuthLayout', () => {
  afterEach(cleanup);

  it('puts the screen in the 360 px column of main, the footer under it and the panel beside it', () => {
    render(
      <AuthLayout heroHeadline="Fast issues" footer="Footer line" panel={<aside>Panel</aside>}>
        <h1>Sign in</h1>
      </AuthLayout>,
    );
    const main = screen.getByRole('main');
    expect(main.textContent).toBe('Sign in');
    expect(main.firstElementChild?.className).toContain('w-360');
    expect(screen.getByRole('contentinfo').textContent).toBe('Footer line');
    // From 1024 px the panel shows and the hero hides; below, the other way round.
    expect(screen.getByText('Panel').parentElement?.className).toMatch(/hidden.*lg:flex/);
    expect(screen.getByRole('region', { name: 'About Thrustq' }).className).toContain('lg:hidden');
  });
});
