// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SignInLayout, signInChangelog } from './sign-in-layout';

describe('SignInLayout', () => {
  afterEach(cleanup);

  it('puts the step in the auth split layout with the panel, the phone hero and the footer', () => {
    render(
      <SignInLayout>
        <h1>Step</h1>
      </SignInLayout>,
    );
    expect(within(screen.getByRole('main')).getByRole('heading', { name: 'Step' })).toBeTruthy();
    expect(screen.getAllByRole('region', { name: 'About Thrustq' })).toHaveLength(2);
    expect(screen.getByRole('contentinfo').textContent).toMatch(/link and code work for 15 minutes/);
  });

  it('claims nothing in the "New" strip that is not built: a fact about signing in', () => {
    render(
      <SignInLayout>
        <h1>Step</h1>
      </SignInLayout>,
    );
    expect(screen.getByText('New').parentElement?.textContent).toBe(`New${signInChangelog}`);
    expect(document.body.textContent).not.toMatch(/Board view/);
  });
});
