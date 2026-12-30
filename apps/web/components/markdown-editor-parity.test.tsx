// @vitest-environment jsdom

// What the renderer does past GFM (#698): ticking task boxes, collapsible sections, issue keys and colored code.

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { parseMentions } from '@thrustq/shared';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { highlight } from '../lib/markdown/highlight';
import { type IssueRefs, issueKeysIn, MAX_ISSUE_LINKS } from '../lib/markdown/issue-refs';
import { setTask } from '../lib/markdown/tasks';
import { isChecked } from '../lib/testing/checked';
import { Markdown } from './markdown';

afterEach(cleanup);

/** A text whose boxes can be ticked, as a host keeps it. */
function Ticking({ start, onChange }: { start: string; onChange?: (markdown: string) => void }) {
  const [text, setText] = useState(start);
  return (
    <Markdown
      onToggleTask={(next) => {
        setText(next);
        onChange?.(next);
      }}
    >
      {text}
    </Markdown>
  );
}

describe('task boxes', () => {
  it('are read-only without a way to change them', () => {
    render(<Markdown>{'- [ ] one'}</Markdown>);
    expect(screen.getByRole('checkbox', { name: 'one' }).hasAttribute('data-disabled')).toBe(true);
  });

  it('tick and untick the box that was pressed, and change nothing else', async () => {
    const seen: string[] = [];
    const source = '- [ ] one\n  - [x] two **bold**\n\n> 1. [ ] three\n\n- [ ] four\n\n  more of four';
    render(<Ticking start={source} onChange={(next) => seen.push(next)} />);
    expect(screen.getAllByRole('checkbox').map((box) => box.getAttribute('aria-label'))).toEqual([
      'one',
      'two bold',
      'three',
      'four more of four',
    ]);
    await userEvent.click(screen.getByRole('checkbox', { name: 'two bold' }));
    expect(seen.at(-1)).toBe(source.replace('[x] two', '[ ] two'));
    await userEvent.click(screen.getByRole('checkbox', { name: 'three' }));
    expect(seen.at(-1)).toBe(source.replace('[x] two', '[ ] two').replace('[ ] three', '[x] three'));
    expect(isChecked(screen.getByRole('checkbox', { name: 'three' }))).toBe(true);
  });

  it('are named by what the item shows, not by the name typed into a mention', () => {
    render(<Markdown>{'- [ ] ask [@Somebody Else](mention:00000000-0000-4000-8000-000000000001)'}</Markdown>);
    expect(screen.getByRole('checkbox').getAttribute('aria-label')).toBe('ask @Unknown person');
  });

  it('leave a box written in code alone', async () => {
    const seen: string[] = [];
    const source = '```\n- [ ] not a task\n```\n\n- [ ] a task';
    render(<Ticking start={source} onChange={(next) => seen.push(next)} />);
    await userEvent.click(screen.getByRole('checkbox'));
    expect(seen).toEqual(['```\n- [ ] not a task\n```\n\n- [x] a task']);
  });

  it('counts past a byte order mark and line endings of two characters', async () => {
    const seen: string[] = [];
    render(<Ticking start={'\uFEFF- [ ] one\r\n- [ ] two'} onChange={(next) => seen.push(next)} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'two' }));
    expect(seen).toEqual(['\uFEFF- [ ] one\r\n- [x] two']);
  });

  it('sets nothing where there is no box', () => {
    expect(setTask('[a] b', 1, true)).toBeNull();
    expect(setTask('[x]', 1, false)).toBe('[ ]');
  });
});

describe('collapsible sections', () => {
  it('puts what stands between the markers under the title', () => {
    const { container } = render(<Markdown>{'+++ The **details**\n- inside\n\n+++\nafter'}</Markdown>);
    const section = container.querySelector('details');
    expect(section?.querySelector('summary')?.textContent).toBe('The details');
    expect(section?.querySelector('li')?.textContent).toBe('inside');
    expect(section?.textContent).not.toContain('after');
    expect(container.textContent).not.toContain('+++');
  });

  it('nests', () => {
    const { container } = render(<Markdown>{'+++ outer\n+++ inner\ntext\n+++\n+++'}</Markdown>);
    expect(container.querySelector('details details')?.textContent).toBe('innertext');
  });

  it('shows a marker with no partner as it was typed', () => {
    const { container } = render(<Markdown>{'+++ b/file\ntext'}</Markdown>);
    expect(container.querySelector('details')).toBeNull();
    expect(container.textContent).toContain('+++ b/file');
  });

  it('leaves code as it is', () => {
    const { container } = render(<Markdown>{'```\n+++ a\nb\n+++\n```'}</Markdown>);
    expect(container.querySelector('details')).toBeNull();
    expect(container.querySelector('pre')?.textContent).toBe('+++ a\nb\n+++\n');
  });

  it('shows a text nested too deep as typed', () => {
    const source = `${'+++ a\n'.repeat(400)}${'+++\n'.repeat(400)}`;
    const { container } = render(<Markdown>{source}</Markdown>);
    expect(container.querySelector('details')).toBeNull();
  });

  it('keeps the server and the page agreeing on who is mentioned', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    // A marker ends the paragraph, so this is no link.
    expect(parseMentions(`[a\n+++ x](mention:${id})`)).toEqual([]);
    expect(parseMentions(`+++ for [@a](mention:${id})\n+++`)).toEqual([id]);
  });
});

describe('issue keys', () => {
  const refs: IssueRefs = { 'WEB-42': { status: 'done', title: 'Ship it', href: '/acme/issue/WEB-42' } };

  it('links the keys the copy knows, outside code and links', () => {
    render(<Markdown issues={refs}>{'See WEB-42, WEB-7 and `WEB-42`, [WEB-42](https://a.test) or xWEB-42.'}</Markdown>);
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/acme/issue/WEB-42', 'https://a.test']);
    expect(links[0]?.getAttribute('title')).toBe('Ship it');
    expect(links[0]?.querySelector('[aria-label="Done"]')).not.toBeNull();
  });

  it('finds each key once and stops at the limit of links', async () => {
    expect(issueKeysIn('WEB-1 WEB-1 API-22 a-1 TOOLONGER-1 WEB-0')).toEqual(['WEB-1', 'API-22']);
    render(<Markdown issues={refs}>{'WEB-42 '.repeat(MAX_ISSUE_LINKS + 5)}</Markdown>);
    expect(await screen.findAllByRole('link', {}, { timeout: 5_000 })).toHaveLength(MAX_ISSUE_LINKS);
  });
});

describe('code', () => {
  it('is colored once the highlighter is there, and stays the same text', async () => {
    const { container } = render(<Markdown>{'```ts\nconst a = "<img onerror=x>"; // hi\n```'}</Markdown>);
    await waitFor(() => expect(container.querySelector('pre span')).not.toBeNull());
    expect(container.querySelector('pre')?.textContent).toBe('const a = "<img onerror=x>"; // hi\n');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('pre code.language-ts')).not.toBeNull();
  });

  it('colors keywords, strings, numbers and comments', () => {
    const kinds = (code: string, language: string) =>
      highlight(code, language)
        ?.filter((token) => token.kind)
        .map((token) => [token.kind, token.text]);
    expect(kinds('const n = 12; // twelve', 'TS')).toEqual([
      ['keyword', 'const'],
      ['number', '12'],
      ['comment', '// twelve'],
    ]);
    expect(kinds("SELECT 'a' -- b", 'sql')).toEqual([
      ['keyword', 'SELECT'],
      ['string', "'a'"],
      ['comment', '-- b'],
    ]);
    expect(kinds('<a href="u">it\'s</a>', 'html')).toEqual([
      ['keyword', 'a'],
      ['string', '"u"'],
      ['keyword', 'a'],
    ]);
    expect(kinds('+new\n-old\n same', 'diff')).toEqual([
      ['added', '+new\n'],
      ['removed', '-old\n'],
    ]);
    expect(kinds('url = http://a.b # c', 'python')).toEqual([['comment', '# c']]);
    expect(highlight('x', 'brainfuck')).toBeNull();
    expect(highlight('x', 'constructor')).toBeNull();
  });

  it.each(['ts', 'python', 'html', 'sql', 'css', 'shell', 'diff'])('reads hostile %s code once', (language) => {
    for (const piece of ['"', '"""', '/*', '<!--', '<', 'a', '1', '\\', '`', '#', '+\n', "'\n"]) {
      const code = piece.repeat(50_000 / piece.length);
      const start = performance.now();
      const tokens = highlight(code, language);
      expect(performance.now() - start).toBeLessThan(500);
      expect(tokens?.map((token) => token.text).join('')).toBe(code);
    }
  });
});
