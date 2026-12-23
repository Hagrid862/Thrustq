import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { slowdown, timeCalibration } from '../lib/testing/budget';
import { Markdown } from './markdown';

// Parse and render together, with the parser on this thread (the page gives a text of this length to a worker).
vi.mock('../lib/markdown/trees', async () => {
  const { parseMarkdown } = await import('../lib/markdown/parse');
  const off = { parseLater: () => () => {}, startParser: () => {}, SYNC_LENGTH: 2_000, DRAW_BUDGET: 10_000 };
  return { ...off, treeNow: parseMarkdown };
});

describe('Markdown performance', () => {
  it('renders a 10,000-character description within budget', () => {
    const block = [
      '## Steps to reproduce',
      '',
      'Open the **board**, drag an issue to *Done* and reload. See [the log](https://example.com/log) and `WEB-42`.',
      '',
      '- [x] first step with ~~old~~ text',
      '- [ ] second step, www.example.com',
      '  1. nested',
      '',
      '> A quote with `inline code`.',
      '',
      '```ts',
      'const issue = await api.issues.get("WEB-42");',
      '```',
      '',
      '| Field | Value |',
      '| --- | --- |',
      '| Status | In Progress |',
      '',
    ].join('\n');
    const markdown = block.repeat(Math.ceil(10_000 / block.length)).slice(0, 10_000);
    expect(markdown).toHaveLength(10_000);

    expect(renderToStaticMarkup(<Markdown>{markdown}</Markdown>)).toContain('<table'); // and a warm-up
    const calibrations: number[] = [];
    const runs = Array.from({ length: 7 }, () => {
      calibrations.push(timeCalibration());
      const start = performance.now();
      renderToStaticMarkup(<Markdown>{markdown}</Markdown>);
      return performance.now() - start;
    });
    const best = Math.min(...runs);
    const factor = slowdown(calibrations);
    console.info(
      `Markdown: 10,000 characters in ${best.toFixed(1)} ms (best of 7, machine slowdown ${factor.toFixed(1)}x)`,
    );
    // Budget: 100 ms to parse and render on a developer laptop (about 30 ms measured on Apple Silicon), stretched
    // when the machine is busy (see `lib/testing/budget.ts`). Shared CI runners measured about 140 ms while other
    // packages test in parallel, so CI only guards against a blow-up (say, quadratic parsing).
    expect(best).toBeLessThan(Math.max(100 * factor, process.env.CI ? 400 : 0));
  });
});
