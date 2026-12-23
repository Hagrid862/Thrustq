// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeIdentityHint } from '../lib/sync/identity-hint';
import { FakeParser } from '../lib/testing/fake-parser';

/** A text the worker parses (`lib/markdown/trees.ts`). */
const long = (name: string, length = 5_000) => `**${name}** ${'word '.repeat(length / 5)}`;

let Markdown: ComponentType<{ children: string; mentions?: Record<string, string> }>;
let useParseAhead: (markdown: string | null) => void;
let PARSE_LIMIT_MS: number;
let QUICK_MS: number;

async function load() {
  ({ Markdown, useParseAhead } = await import('./markdown'));
  ({ PARSE_LIMIT_MS } = await import('../lib/markdown/workers'));
  ({ QUICK_MS } = await import('../lib/markdown/trees'));
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  localStorage.clear();
  writeIdentityHint('acme', { userId: 'ada', workspaceId: 'acme' });
  FakeParser.started = [];
  vi.stubGlobal('Worker', FakeParser);
  await load();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A host of the editor: the text is being written. */
function Editing({ text }: { text: string }) {
  useParseAhead(text);
  return null;
}

const shown = (container: HTMLElement) => container.firstElementChild as HTMLElement;
const strong = (container: HTMLElement) => container.querySelector('strong')?.textContent;
const after = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const parsed = (ms?: number) =>
  act(async () => {
    FakeParser.last.load();
    FakeParser.last.answer(ms);
  });

describe('Markdown of a long text', () => {
  it('starts the worker with the first text, so its code is there for later', () => {
    render(<Markdown>short</Markdown>);
    expect(FakeParser.started).toHaveLength(1);
  });

  it('takes its place unseen, and shows formatted when the worker is done', async () => {
    const { container } = render(<Markdown>{long('a')}</Markdown>);
    expect(shown(container).classList).toContain('invisible');
    expect(shown(container).getAttribute('aria-busy')).toBe('true');
    await parsed();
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
    await parsed();
    expect(strong(container)).toBe('a');
  });

  it('keeps the names of the text it keeps on screen', () => {
    const [ana, ben] = ['0193f800-0000-7000-8000-00000000000a', '0193f800-0000-7000-8000-00000000000b'];
    const { container, rerender } = render(<Markdown mentions={{ [ana]: 'Ana' }}>{`[@a](mention:${ana})`}</Markdown>);
    rerender(<Markdown mentions={{ [ben]: 'Ben' }}>{`[@b](mention:${ben}) ${long('a')}`}</Markdown>);
    expect(container.textContent).toBe('@Ana');
  });

  it('shows the new text as typed when it takes long, not the old one', () => {
    const { container, rerender } = render(<Markdown>**before**</Markdown>);
    rerender(<Markdown>{long('a')}</Markdown>);
    after(1_000);
    expect(shown(container).textContent).toBe(long('a'));
  });

  it('is formatted in the first draw the next time', async () => {
    const first = render(<Markdown>{long('a')}</Markdown>);
    await parsed();
    first.unmount();
    const { container } = render(<Markdown>{long('a')}</Markdown>);
    expect(strong(container)).toBe('a');
  });

  it('is formatted in the first draw after a reload when the parser was quick with it', async () => {
    render(<Markdown>{long('a')}</Markdown>);
    await parsed(QUICK_MS);
    cleanup();
    vi.resetModules();
    await load();
    const { container } = render(<Markdown>{long('a')}</Markdown>);
    expect(strong(container)).toBe('a');
    expect(shown(container).hasAttribute('aria-busy')).toBe(false);
  });

  it('is parsed while it is written, and formatted in the first draw once saved', async () => {
    const editing = render(<Editing text={long('a')} />);
    expect(FakeParser.started).toHaveLength(0);
    after(1_000);
    await parsed();
    editing.unmount();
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

  it('names the person a link goes to in a text the worker parsed', async () => {
    const id = '0193f800-0000-7000-8000-00000000000a';
    const text = `[typed][1] ${'word '.repeat(1_000)}\n\n[1]: mention:${id}\n[1]: https://example.com/`;
    const { container } = render(<Markdown mentions={{ [id]: 'Ana' }}>{text}</Markdown>);
    await parsed();
    expect(container.querySelector('p')?.textContent).toMatch(/^@Ana word/);
    expect(container.querySelector('a')).toBeNull();
  });

  it('is formatted by the page when the worker cannot be loaded', async () => {
    const { container } = render(<Markdown>{long('a')}</Markdown>);
    await act(async () => FakeParser.last.onerror?.());
    after(0);
    expect(strong(container)).toBe('a');
  });

  it('is shown as typed where there is no worker and the text is too long for the page', async () => {
    vi.stubGlobal('Worker', undefined);
    const { container } = render(<Markdown>{long('a', 30_000)}</Markdown>);
    expect(shown(container).textContent).toBe(long('a', 30_000));
    expect(shown(container).classList).not.toContain('invisible');
  });
});
