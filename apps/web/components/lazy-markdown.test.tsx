// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LazyMarkdown } from './lazy-markdown';

afterEach(cleanup);

describe('LazyMarkdown', () => {
  it('shows the text as typed until the renderer is there, then formats it', async () => {
    render(<LazyMarkdown>{'Ship **soon**'}</LazyMarkdown>);
    expect(screen.getByText('Ship **soon**')).toBeDefined();
    expect((await screen.findByText('soon')).tagName).toBe('STRONG');
  });
});
