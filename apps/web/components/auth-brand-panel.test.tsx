// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthBrandPanel } from './auth-brand-panel';
import { AuthProductPreview } from './auth-product-preview';

describe('AuthBrandPanel', () => {
  afterEach(cleanup);

  it('shows the "New" strip, the preview, the headline, the body and three shortcut hints', () => {
    render(
      <AuthBrandPanel changelog="Board view" headline="Fast" body="Local-first." preview={<AuthProductPreview />} />,
    );
    const panel = screen.getByRole('region', { name: 'About Thrustq' });
    expect(within(panel).getByText('New').parentElement?.textContent).toBe('NewBoard view');
    expect(within(panel).getByRole('heading', { level: 2, name: 'Fast' })).toBeTruthy();
    expect(within(panel).getByText('Local-first.')).toBeTruthy();
    const hints = within(panel)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(hints).toHaveLength(3);
    expect(hints.join(' ')).toMatch(/Create issue.*Search issues.*Open command menu/);
  });

  it('keeps the sample issues of the preview away from screen readers', () => {
    render(<AuthBrandPanel changelog="c" headline="h" body="b" preview={<AuthProductPreview />} />);
    expect(screen.getByText('WEB-42').closest('[aria-hidden="true"]')).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'Ben Lee' })).toBeNull();
  });
});
