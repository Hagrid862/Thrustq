// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShortcutHint } from './shortcut-hint';

describe('ShortcutHint', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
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
