import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import RootLayout, { generateViewport } from './layout';

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined) }),
}));

const render = async () => renderToStaticMarkup(await RootLayout({ children: <p>Page</p> }));

describe('RootLayout', () => {
  beforeEach(() => jar.clear());

  it('mounts the toast viewport once, so a toast raised anywhere in the app has somewhere to show', async () => {
    const html = await render();
    expect(html).toContain('<p>Page</p>');
    // The viewport's live regions exist before any toast arrives (accessibility.md, Feedback).
    expect(html).toContain('role="status"');
    expect(html).toContain('role="alert"');
  });

  it('leaves the theme to the system unless the person chose one', async () => {
    expect(await render()).not.toContain('data-theme');
    jar.set('thrustq-theme', 'nonsense');
    expect(await render()).not.toContain('data-theme');
  });

  it.each(['light', 'dark'])('renders the chosen %s theme from its cookie', async (theme) => {
    jar.set('thrustq-theme', theme);
    expect(await render()).toContain(`data-theme="${theme}"`);
  });

  it('colours the browser bars after the chosen theme, or after the system', async () => {
    const colors = async () => {
      const { themeColor } = await generateViewport();
      return Array.isArray(themeColor) ? themeColor.map((entry) => entry.color) : [];
    };
    expect(await colors()).toEqual(['#F4F6F5', '#0B0D0D']);
    jar.set('thrustq-theme', 'dark');
    expect(await colors()).toEqual(['#0B0D0D', '#0B0D0D']);
  });
});
