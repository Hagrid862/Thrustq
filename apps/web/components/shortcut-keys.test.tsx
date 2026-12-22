// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setSingleKeyShortcuts } from '../lib/shortcuts/preference';
import { ShortcutKeys } from './shortcut-keys';

describe('ShortcutKeys', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('writes Ctrl outside Apple platforms and says the key names', () => {
    const { container } = render(<ShortcutKeys shortcut="toggle-sidebar" />);
    expect(screen.getByText('Ctrl \\').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByText('Control Backslash').classList.contains('sr-only')).toBe(true);
    expect(container.querySelector('kbd')).not.toBeNull();
  });

  it('writes ⌘ on Apple platforms, and Ctrl in the server render', () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    render(<ShortcutKeys shortcut="toggle-sidebar" aria-hidden />);
    expect(screen.getByText('⌘\\').tagName).toBe('KBD');
    expect(renderToString(<ShortcutKeys shortcut="toggle-sidebar" aria-hidden />)).toContain('Ctrl \\');
  });

  it('draws nothing for a single-key shortcut that is off, and still draws one with ⌘ or Ctrl', () => {
    const { container } = render(<ShortcutKeys shortcut="create-issue" />);
    expect(container.querySelector('kbd')).not.toBeNull();
    act(() => setSingleKeyShortcuts(false));
    expect(container.innerHTML).toBe('');
    render(<ShortcutKeys shortcut="toggle-sidebar" />);
    expect(screen.getByText('Ctrl \\')).toBeDefined();
    act(() => setSingleKeyShortcuts(true));
  });

  it('takes only shortcuts of the registry', () => {
    // @ts-expect-error: a key written as a string is a type error, here as in menus, tooltips and buttons.
    const wrong = () => <ShortcutKeys shortcut="C" />;
    expect(wrong).toBeDefined();
  });

  it('is how every keycap for a shortcut is drawn: no key written inside a Kbd', () => {
    const root = path.join(import.meta.dirname, '..');
    const sources = ['components', 'app'].flatMap((directory) =>
      (readdirSync(path.join(root, directory), { recursive: true }) as string[])
        .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
        .map((file) => path.join(directory, file))
        // The keycap's own specimen shows a plain one.
        .filter((file) => file !== path.join('app', 'dev', 'components', 'sections', 'kbd.tsx')),
    );
    const literal = /<Kbd[^>]*>\s*[^\s{<]|\bshortcut="[^"]{1,2}"/;
    expect(sources.filter((file) => literal.test(readFileSync(path.join(root, file), 'utf8')))).toEqual([]);
  });
});
