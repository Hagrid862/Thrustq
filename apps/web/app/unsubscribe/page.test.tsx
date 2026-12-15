// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import UnsubscribePage, { metadata } from './page';

const token = `v1.0198f3a0-0000-7000-8000-000000000001.all.assigned.${'A'.repeat(43)}`;

describe('the unsubscribe page', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('sends no Referer and asks not to be indexed', () => {
    expect(metadata.referrer).toBe('no-referrer');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it('renders in the auth layout, calls nothing on load, and POSTs the token in the body when the button is pressed', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ status: 'unsubscribed' }));
    vi.stubGlobal('fetch', fetch);
    window.history.replaceState(null, '', `/unsubscribe#token=${token}`);
    render(<UnsubscribePage />);
    expect(screen.getByRole('main')).toBeTruthy();
    const button = await screen.findByRole('button', { name: 'Turn off these emails' });
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).not.toBe('true'));
    expect(fetch).not.toHaveBeenCalled();

    await userEvent.setup().click(button);

    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('/api/notifications/unsubscribe');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ token });
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
  });
});
