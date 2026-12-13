// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useDocumentTitle } from './use-document-title';

function Titled({ text }: { text: string }) {
  useDocumentTitle(text);
  return null;
}

/** What Next does on a navigation: the next page's `<title>` lands in `<head>` in the same commit as the new address. */
function navigateTo(path: string, title: string) {
  window.history.pushState({}, '', path);
  const element = document.createElement('title');
  element.textContent = title;
  document.head.appendChild(element);
}

describe('useDocumentTitle', () => {
  beforeEach(() => {
    window.history.pushState({}, '', '/acme/project/NOPE');
    document.head.innerHTML = '<title>NOPE · Thrustq</title>';
  });
  afterEach(() => {
    cleanup();
    document.head.innerHTML = '';
  });

  it('names the document, and again when the route renders its own title', async () => {
    render(<Titled text="Not found" />);
    expect(document.title).toBe('Not found');
    document.head.querySelector('title')?.replaceChildren('NOPE · Thrustq');
    await Promise.resolve();
    expect(document.title).toBe('Not found');
  });

  it('gives the route its title back when it unmounts on the same address', () => {
    const { unmount } = render(<Titled text="Not found" />);
    unmount();
    expect(document.title).toBe('NOPE · Thrustq');
  });

  it('leaves the next page its own title after a navigation', async () => {
    const { unmount } = render(<Titled text="Not found" />);
    document.head.querySelector('title')?.remove();
    navigateTo('/acme/my-issues', 'My issues · Thrustq');
    await Promise.resolve();
    unmount();
    expect(document.title).toBe('My issues · Thrustq');
  });
});
