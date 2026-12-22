// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setSingleKeyShortcuts } from '../lib/shortcuts/preference';
import { ShortcutHint } from './shortcut-hint';

describe('ShortcutHint', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('is not there for a single-key shortcut that is off', () => {
    const { container } = render(<ShortcutHint shortcut="create-issue" />);
    expect(container.querySelector('[data-shortcut-hint]')).not.toBeNull();
    act(() => setSingleKeyShortcuts(false));
    expect(container.innerHTML).toBe('');
    act(() => setSingleKeyShortcuts(true));
  });

  it('is decorative, and drawn by a pseudo-element so it is not text content', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const { container } = render(<ShortcutHint shortcut="submit" className="text-small" />);
    const hint = container.firstElementChild as HTMLElement;
    expect(hint.tagName).toBe('SPAN');
    expect(hint.getAttribute('aria-hidden')).toBe('true');
    expect(hint.getAttribute('data-shortcut-hint')).toBe('⌘Enter');
    expect(hint.textContent).toBe('');
    expect(hint.classList.contains('text-small')).toBe(true);
    // An empty text alternative keeps the generated text out of the accessible name too (Label in Name).
    expect(hint.className).toContain('after:content-[attr(data-shortcut-hint)_/_""]');
  });
});
