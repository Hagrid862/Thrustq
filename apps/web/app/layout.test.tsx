import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import RootLayout from './layout';

describe('RootLayout', () => {
  it('mounts the toast viewport once, so a toast raised anywhere in the app has somewhere to show', () => {
    const html = renderToStaticMarkup(
      <RootLayout>
        <p>Page</p>
      </RootLayout>,
    );
    expect(html).toContain('<p>Page</p>');
    // The viewport's live regions exist before any toast arrives (accessibility.md, Feedback).
    expect(html).toContain('role="status"');
    expect(html).toContain('role="alert"');
  });
});
