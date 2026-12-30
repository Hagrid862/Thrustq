import { describe, expect, it } from 'vitest';
import { movedPages } from './moved-pages';
import { routePatterns } from './routes';

describe('movedPages', () => {
  it('leave the API’s addresses alone, which have the same shape', () => {
    for (const { source } of movedPages) expect(source).toMatch(/^\/:workspace\(\(\?!api\/\)/);
  });

  it('lead to pages that exist', () => {
    const pages = Object.values(routePatterns).map((pattern) => pattern.replace(/\[(\w+)\]/g, ':$1'));
    for (const { destination } of movedPages) expect(pages).toContain(destination);
  });
});
