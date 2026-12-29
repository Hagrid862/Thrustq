// @vitest-environment jsdom
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Markdown } from './markdown';

// The converter lives in scripts/import-core, which the web image does not copy (apps/web/Dockerfile) and `next build`
// type-checks this file, so it is loaded at run time by a path the type checker cannot follow.
// Vitest runs in apps/web.
const fromCore = (file: string) => pathToFileURL(resolve(process.cwd(), '../../scripts/import-core/src', file)).href;
const { adfToMarkdown } = (await import(/* @vite-ignore */ fromCore('adf.ts'))) as {
  adfToMarkdown: (adf: unknown) => { markdown: string; losses: string[] };
};
const { adfAddressCases, adfFixtures } = (await import(/* @vite-ignore */ fromCore('adf.fixtures.ts'))) as {
  adfFixtures: { name: string; adf: unknown; visible: string }[];
  adfAddressCases: { name: string; adf: unknown; visible: string; hrefs: string[] }[];
};

// The Jira importer (#455, #458) writes what `adfToMarkdown` makes into descriptions and comments. This is the check that
// the safe renderer shows it as written: the words are the words of the ADF, and nothing it makes is a tag, an attribute
// or a link the renderer would not have let through.
const allowedTags = new Set(
  'div p br strong em del a code pre blockquote ul ol li input hr h1 h2 h3 h4 h5 h6 table thead tbody tr th td span'.split(
    ' ',
  ),
);

describe('Markdown shows the output of the Jira ADF converter', () => {
  afterEach(cleanup);

  it.each(adfFixtures.map((fixture) => [fixture.name, fixture] as const))('%s', (_name, fixture) => {
    const { container } = render(<Markdown>{adfToMarkdown(fixture.adf).markdown}</Markdown>);
    expect((container.textContent ?? '').replace(/\s+/g, ' ').trim()).toBe(fixture.visible);
    for (const element of container.querySelectorAll('*')) {
      // A task's box is the app's own checkbox, with its mark drawn inside; nothing of the text gets in there.
      if (element.parentElement?.closest('[role="checkbox"]')) continue;
      expect(allowedTags, `<${element.localName}>`).toContain(element.localName);
    }
    for (const link of container.querySelectorAll('a')) {
      expect(link.getAttribute('href') ?? '', link.textContent ?? '').toMatch(/^(https?:\/\/|mailto:)/i);
    }
    expect(container.querySelector('img, script, style, iframe')).toBeNull();
  });

  // A bare address in a comment: the renderer would link it itself, with the backslashes of the escaping in the target.
  it.each(adfAddressCases.map((fixture) => [fixture.name, fixture] as const))('address: %s', (_name, fixture) => {
    const { container } = render(<Markdown>{adfToMarkdown(fixture.adf).markdown}</Markdown>);
    expect((container.textContent ?? '').replace(/\s+/g, ' ').trim()).toBe(fixture.visible);
    expect([...container.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual(fixture.hrefs);
    for (const link of container.querySelectorAll('a')) {
      // The text of the link is the address as written, and the target has none of the escaping.
      expect(link.getAttribute('href')).not.toContain('%5C_');
      expect(fixture.visible).toContain(link.textContent ?? '');
    }
  });

  // A table cell is one line, so a code block in it is a code span: nothing in the code may become Markdown.
  const markup = '[@Ann](mention:0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b) [x](https://other.test)';
  const codeBlock = (value: string) => ({ type: 'codeBlock', content: [{ type: 'text', text: value }] });
  const inlineCode = (value: string) => ({
    type: 'paragraph',
    content: [{ type: 'text', text: value, marks: [{ type: 'code' }] }],
  });
  const table = (content: unknown) => ({
    type: 'table',
    content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [content] }] }],
  });

  it.each([
    ['a code block with a run of backticks', codeBlock(`a \`\`\` ${markup}`)],
    ['a code block with a backslash before a pipe', codeBlock(`a\\| ${markup}`)],
    ['inline code with a backslash before a pipe', inlineCode(`a\\| ${markup}`)],
    ['a code block in a table in a table', table(codeBlock(`a\\| \`\`\` ${markup}`))],
  ])('keeps code in a table cell as code: %s', (_name, content) => {
    const { markdown } = adfToMarkdown({ version: 1, type: 'doc', content: [table(content)] });
    const { container } = render(<Markdown>{markdown}</Markdown>);
    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelectorAll('td')).toHaveLength(1);
    expect(container.querySelector('td')?.textContent).toContain(markup);
  });

  // A cell too many is not shown at all, so a split cell would push what follows it out of sight.
  it.each([
    ['inline code', inlineCode('a\\|b')],
    ['a code block', codeBlock('a\\|b')],
  ])('keeps all of a row in view when %s holds a backslash and a pipe', (_name, content) => {
    const words = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] });
    const cell = (...inside: unknown[]) => ({ type: 'tableCell', content: inside });
    const row = { type: 'tableRow', content: [cell(content, words('after the code')), cell(words('next cell'))] };
    const { markdown } = adfToMarkdown({ version: 1, type: 'doc', content: [{ type: 'table', content: [row] }] });
    const { container } = render(<Markdown>{markdown}</Markdown>);
    const cells = [...container.querySelectorAll('td')].map((element) => element.textContent);
    expect(cells).toEqual([expect.stringContaining('after the code'), 'next cell']);
  });

  it('shows neighbours that share bold, italic or strike as one span with no asterisk or tilde of its own', () => {
    const fixture = adfFixtures.find((candidate) => candidate.name.startsWith('neighbours that share bold'));
    const { container } = render(<Markdown>{adfToMarkdown(fixture?.adf).markdown}</Markdown>);
    expect(container.textContent).toBe('HelloWorld and ab then xyz');
    expect([...container.querySelectorAll('strong')].map((element) => element.textContent)).toEqual([
      'HelloWorld',
      'ab',
      'xyz',
    ]);
    expect([...container.querySelectorAll('em')].map((element) => element.textContent)).toEqual(['World', 'x']);
    expect([...container.querySelectorAll('code')].map((element) => element.textContent)).toEqual(['a', 'y']);
  });

  it('shows a run whose bold, italic or strike span is dropped with no asterisk or tilde left over', () => {
    const fixture = adfFixtures.find((candidate) => candidate.name.startsWith('a run that shares bold'));
    const { container } = render(<Markdown>{adfToMarkdown(fixture?.adf).markdown}</Markdown>);
    expect((container.textContent ?? '').replace(/\s+/g, ' ').trim()).toBe(fixture?.visible);
    expect(container.textContent).not.toMatch(/[*~]/);
    // The span is dropped, the italic that stands on its own in the last paragraph is kept.
    expect([...container.querySelectorAll('em')].map((element) => element.textContent)).toEqual(['b.', 'y']);
  });

  it('keeps the structure: headings, lists, a table, a quote, a code block and a rule', () => {
    const fixture = (name: string) => adfFixtures.find((candidate) => candidate.name.startsWith(name));
    const html = (name: string) => render(<Markdown>{adfToMarkdown(fixture(name)?.adf).markdown}</Markdown>).container;
    expect(html('headings').querySelectorAll('h3, h4, h5, h6')).toHaveLength(6);
    expect(html('bullet list').querySelectorAll('ul ul, ul ol')).toHaveLength(2);
    expect(html('ordered list with').querySelector('ol')?.getAttribute('start')).toBe('4');
    expect(html('task list').querySelectorAll('input[type=checkbox]')).toHaveLength(2);
    expect(html('table with a header').querySelectorAll('th')).toHaveLength(2);
    expect(html('blockquote').querySelector('blockquote ul')).not.toBeNull();
    expect(html('code block').querySelector('pre code.language-typescript')).not.toBeNull();
    expect(html('rule').querySelector('hr')).not.toBeNull();
    expect(html('list item that starts with a rule').querySelector('ul ul > li > hr')).not.toBeNull();
    expect(html('links, and').querySelector('a[href="https://example.com/docs?a=1&b=%282%29"]')).not.toBeNull();
    expect(html('links, and').querySelector('a[href="mailto:team@example.com"] strong')).not.toBeNull();
  });
});
