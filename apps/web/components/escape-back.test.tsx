// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EscapeBack } from './escape-back';

const router = vi.hoisted(() => ({ back: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

describe('EscapeBack', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('goes back on Esc when the person came from a page of the workspace', async () => {
    vi.stubGlobal('navigation', {
      currentEntry: { index: 1 },
      entries: () => [{ url: 'http://x/acme/my-issues' }, { url: 'http://x/acme/issue/WEB-1' }],
    });
    render(<EscapeBack workspace="acme" />);
    await userEvent.setup().keyboard('{Escape}');
    expect(router.back).toHaveBeenCalledOnce();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('goes to My issues when the page was opened directly', async () => {
    render(<EscapeBack workspace="acme" />);
    await userEvent.setup().keyboard('{Escape}');
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/acme/my-issues');
    expect(router.back).not.toHaveBeenCalled();
  });
});
