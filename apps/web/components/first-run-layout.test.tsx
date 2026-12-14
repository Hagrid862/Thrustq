// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FirstRunLayout } from './first-run-layout';

describe('FirstRunLayout', () => {
  afterEach(cleanup);

  it('draws the auth split layout around the screen and names the signed-in address', () => {
    render(<FirstRunLayout email="ana@example.com">Name it</FirstRunLayout>);
    expect(screen.getByRole('main').textContent).toBe('Name it');
    expect(screen.getByRole('contentinfo').textContent).toBe('Signed in as ana@example.com.');
    expect(screen.getAllByRole('region', { name: 'About Thrustq' })).toHaveLength(2);
  });
});
