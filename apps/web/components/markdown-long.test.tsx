// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeParser } from '../lib/testing/fake-parser';

/** A text the worker parses (`lib/markdown/trees.ts`). */
const long = (name: string) => `**${name}** ${'word '.repeat(1_000)}`;

let Markdown: ComponentType<{ children: string; mentions?: Record<string, string> }>;
let PARSE_LIMIT_MS: number;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  FakeParser.started = [];
  vi.stubGlobal('Worker', FakeParser);
  ({ Markdown } = await import('./markdown'));
  ({ PARSE_LIMIT_MS } = await import('../lib/markdown/trees'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const shown = (container: HTMLElement) => container.firstElementChild as HTMLElement;
const strong = (container: HTMLElement) => container.querySelector('strong')?.textContent;
const after = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe('Markdown of a long text', () => {
  it('starts the worker with the first text, so its code is there for later', () => {
    render(<Markdown>short</Markdown>);
    expect(FakeParser.started).toHaveLength(1);
  });

  it('takes its place unseen, and shows formatted when the worker is done', async () => {
    const { container } = render(<Markdown>{long('a')}</Markdown>);
    expect(shown(container).classList).toContain('invisible');
    expect(shown(container).getAttribute('aria-busy')).toBe('true');
    await act(async () => {
      FakeParser.last.load();
      FakeParser.last.answer();
    });
    expect(strong(container)).toBe('a');
    expect(shown(container).classList).not.toContain('invisible');
    expect(shown(container).hasAttribute('aria-busy')).toBe(false);
  });

  it('shows as typed while it takes long, then formatted', async () => {
    const { container } = render(<Markdown>{long('a')}</Markdown>);
    act(() => FakeParser.last.load());
    after(1_000);
    expect(shown(container).classList).not.toContain('invisible');
    expect(shown(container).textContent).toBe(long('a'));
    await act(async () => FakeParser.last.answer());
    expect(strong(container)).toBe('a');
  });

  it('stays as typed when the parser runs out of time', async () => {
    const { container } = render(<Markdown>{long('a')}</Markdown>);
    act(() => FakeParser.last.load());
    await act(async () => vi.advanceTimersByTime(PARSE_LIMIT_MS));
    expect(shown(container).textContent).toBe(long('a'));
    expect(shown(container).children).toHaveLength(0);
    expect(shown(container).classList).not.toContain('invisible');
    expect(shown(container).hasAttribute('aria-busy')).toBe(false);
  });

  it('keeps the formatted text on screen while a new one is parsed', async () => {
    const { container, rerender } = render(<Markdown>**before**</Markdown>);
    rerender(<Markdown>{long('a')}</Markdown>);
    expect(strong(container)).toBe('before');
    expect(shown(container).classList).not.toContain('invisible');
    await act(async () => {
      FakeParser.last.load();
      FakeParser.last.answer();
    });
    expect(strong(container)).toBe('a');
  });

  it('shows the new text as typed when it takes long, not the old one', () => {
    const { container, rerender } = render(<Markdown>**before**</Markdown>);
    rerender(<Markdown>{long('a')}</Markdown>);
    after(1_000);
    expect(shown(container).textContent).toBe(long('a'));
  });

  it('is formatted in the first draw the next time', async () => {
    const first = render(<Markdown>{long('a')}</Markdown>);
    await act(async () => {
      FakeParser.last.load();
      FakeParser.last.answer();
    });
    first.unmount();
    const { container } = render(<Markdown>{long('a')}</Markdown>);
    expect(strong(container)).toBe('a');
  });

  it('shows the current name of a mentioned person, on a tree it has kept', async () => {
    const id = '0193f800-0000-7000-8000-00000000000a';
    const text = `[@typed](mention:${id}) ${'word '.repeat(10)}`;
    const { container, rerender } = render(<Markdown mentions={{ [id]: 'Ana' }}>{text}</Markdown>);
    expect(container.textContent).toContain('@Ana');
    rerender(<Markdown mentions={{ [id]: 'Ana Smith' }}>{text}</Markdown>);
    expect(container.textContent).toContain('@Ana Smith');
  });

  it('is shown as typed where there is no worker', async () => {
    vi.stubGlobal('Worker', undefined);
    const { container } = render(<Markdown>{long('a')}</Markdown>);
    expect(shown(container).textContent).toBe(long('a'));
    expect(shown(container).classList).not.toContain('invisible');
  });
});
