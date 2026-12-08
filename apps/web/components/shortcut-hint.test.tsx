// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShortcutHint } from './shortcut-hint';

describe('ShortcutHint', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('is decorative plain text for the platform', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    render(<ShortcutHint shortcut="submit" className="text-small" />);
    const hint = screen.getByText('⌘Enter');
    expect(hint.tagName).toBe('SPAN');
    expect(hint.getAttribute('aria-hidden')).toBe('true');
    expect(hint.classList.contains('text-small')).toBe(true);
  });
});
