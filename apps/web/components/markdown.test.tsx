// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { formatMention, parseMentions } from '@thrustq/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { isChecked } from '../lib/testing/checked';
import { Markdown, safeUrl } from './markdown';

/** Tags the renderer may output (plus its wrapping `div` and the table's scroll `div`). */
const allowedTags = new Set(
  'div p br strong em del a code pre blockquote ul ol li input hr h1 h2 h3 h4 h5 h6 table thead tbody tr th td span'.split(
    ' ',
  ),
);
const allowedAttributes = new Set([
  'class',
  'href',
  'title',
  'target',
  'rel',
  'type',
  'checked',
  'disabled',
  'start',
  'style',
  'tabindex',
  // The name of a task's box: the item's own text.
  'aria-label',
]);

function renderMarkdown(markdown: string) {
  return render(<Markdown>{markdown}</Markdown>).container;
}

/** Fails on any element, attribute or URL the renderer must never produce. */
function expectSafe(container: HTMLElement) {
  for (const element of container.querySelectorAll('*')) {
    // A task's box is the app's own checkbox, its mark and hidden input included; nothing of the text gets in there.
    if (element.closest('[role="checkbox"]') || element.previousElementSibling?.getAttribute('role') === 'checkbox') {
      continue;
    }
    expect(allowedTags, `<${element.localName}>`).toContain(element.localName);
    for (const { name, value } of element.attributes) {
      expect(allowedAttributes, `${name}="${value}"`).toContain(name);
      if (name === 'href') expect(value).toMatch(/^(https?:\/\/|mailto:|\/|#|\?|[\w.-]+(\/|$))/i);
      if (name === 'style') expect(value).toMatch(/^text-align: (left|center|right);?$/);
    }
  }
}

describe('Markdown', () => {
  afterEach(cleanup);

  it('renders the supported Markdown in type/reading', () => {
    const container = renderMarkdown(
      [
        '# Heading',
        '',
        'Some **bold**, *italic*, ~~gone~~ and `code`.',
        '',
        '- one',
        '- two',
        '',
        '3. three',
        '',
        '> quoted',
        '',
        '```ts',
        'const a = 1;',
        '```',
        '',
        '- [x] done',
        '- [ ] todo',
        '',
        '| a | b |',
        '| :-- | --: |',
        '| 1 | 2 |',
        '',
        '---',
      ].join('\n'),
    );
    expect(container.firstElementChild?.classList.contains('text-reading')).toBe(true);
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    expect(screen.getByText('italic').tagName).toBe('EM');
    expect(screen.getByText('gone').tagName).toBe('DEL');
    expect(screen.getByText('code').tagName).toBe('CODE');
    expect(screen.getByText('three').closest('ol')?.getAttribute('start')).toBe('3');
    expect(screen.getByText('quoted').closest('blockquote')).not.toBeNull();
    expect(screen.getByText('const a = 1;').className).toContain('language-ts');
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes.map((box) => isChecked(box))).toEqual([true, false]);
    expect(boxes.every((box) => box.hasAttribute('data-disabled'))).toBe(true);
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByText('2').getAttribute('style')).toBe('text-align: right;');
    expect(container.querySelector('hr')).not.toBeNull();
    expectSafe(container);
  });

  it('starts headings at headingLevel and never goes past h6', () => {
    render(<Markdown headingLevel={5}>{'# One\n\n## Two\n\n### Three'}</Markdown>);
    expect(screen.getByRole('heading', { name: 'One' }).tagName).toBe('H5');
    expect(screen.getByRole('heading', { name: 'Two' }).tagName).toBe('H6');
    expect(screen.getByRole('heading', { name: 'Three' }).tagName).toBe('H6');
  });

  it('puts the description under its region heading by default (h3)', () => {
    render(<Markdown>{'# Title'}</Markdown>);
    expect(screen.getByRole('heading', { name: 'Title' }).tagName).toBe('H3');
  });

  it('opens external links in a new tab with noopener', () => {
    render(<Markdown>{'[site](https://example.com "Example") and www.example.org and <https://a.test>'}</Markdown>);
    const link = screen.getByRole('link', { name: 'site' });
    expect(link.getAttribute('href')).toBe('https://example.com');
    expect(link.getAttribute('title')).toBe('Example');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow ugc');
    expect(screen.getByRole('link', { name: 'www.example.org' }).getAttribute('href')).toBe('http://www.example.org');
    expect(screen.getByRole('link', { name: 'https://a.test' }).getAttribute('target')).toBe('_blank');
  });

  it('keeps relative and mailto links in the same tab', () => {
    render(<Markdown>{'[issue](/acme/WEB-42) [mail](mailto:ana@example.com) [top](#top)'}</Markdown>);
    for (const name of ['issue', 'mail', 'top']) {
      expect(screen.getByRole('link', { name }).getAttribute('target')).toBeNull();
    }
  });

  it('turns images into links and never loads them', () => {
    const container = renderMarkdown('![a diagram](https://tracker.example/pixel.png) ![](https://x.test/y.png)');
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('link', { name: 'a diagram' }).getAttribute('href')).toBe(
      'https://tracker.example/pixel.png',
    );
    expect(screen.getByRole('link', { name: 'https://x.test/y.png' })).toBeTruthy();
  });

  it('shows an attached image in place, and offers any other attachment as a download', () => {
    const image = '/api/attachments/0192f000-0000-7000-8000-000000000001';
    const file = '/api/attachments/0192f000-0000-7000-8000-000000000002';
    const container = renderMarkdown(`![shot](${image})\n\n[log.txt](${file})`);
    const shown = screen.getByRole('img', { name: 'shot' });
    expect(shown.getAttribute('src')).toBe(image);
    expect(shown.closest('a')?.getAttribute('href')).toBe(image);
    expect(screen.getByRole('link', { name: 'log.txt' }).hasAttribute('download')).toBe(true);
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });

  it('keeps an attached image inside a link as part of that link', () => {
    const image = '/api/attachments/0192f000-0000-7000-8000-000000000001';
    const container = renderMarkdown(`[![shot](${image})](https://example.com)`);
    expect(container.querySelectorAll('a')).toHaveLength(1);
    expect(container.querySelector('a img')).not.toBeNull();
  });

  it('loads no image from anywhere else, however close the address looks', () => {
    const id = '0192f000-0000-7000-8000-000000000001';
    const container = renderMarkdown(
      [
        `![a](https://evil.test/api/attachments/${id})`,
        `![b](//evil.test/api/attachments/${id})`,
        `![c](/api/attachments/${id}/../../x)`,
        `![d](/api/attachments/${id}?x=1)`,
        '![e](/api/workspaces)',
      ].join(' '),
    );
    expect(container.querySelector('img')).toBeNull();
  });

  it('shows footnotes as the text that was written', () => {
    const container = renderMarkdown('Claim[^1].\n\n[^1]: Source.');
    expect(container.textContent).toContain('Claim[^1].');
    expect(container.textContent).toContain('[^1]: Source.');
    expect(container.querySelector('sup, section, [id]')).toBeNull();
  });

  it('adds layout classes', () => {
    const container = render(<Markdown className="mt-2">text</Markdown>).container;
    expect(container.firstElementChild?.classList.contains('mt-2')).toBe(true);
  });
});

describe('Markdown with hostile input', () => {
  afterEach(cleanup);

  it.each([
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<a href="javascript:alert(1)">x</a>',
    '<iframe src="https://evil.test"></iframe>',
    '<svg onload=alert(1)>',
    '<style>body{display:none}</style>',
    '<div style="position:fixed">x</div>',
    '<object data="x.swf"></object>',
    '<!-- comment --><b onclick="alert(1)">bold</b>',
    '<details open ontoggle=alert(1)>',
    'text <span onmouseover="alert(1)">inline</span> text',
  ])('renders raw HTML as text, never as elements: %s', (markdown) => {
    const container = renderMarkdown(markdown);
    expectSafe(container);
    expect(container.textContent).toContain(markdown);
  });

  it.each([
    '[x](javascript:alert(1))',
    '[x](JaVaScRiPt:alert(1))',
    '[x](javascript&colon;alert(1))',
    '[x](&#106;avascript:alert(1))',
    '[x](&#x6A;avascript:alert(1))',
    '[x](&#0000106;avascript:alert(1))',
    '[x](java&#09;script:alert(1))',
    '[x](java&#10;script:alert(1))',
    '[x](&#1;javascript:alert(1))',
    '[x](<javascript :alert(1)>)',
    '[x](<java\tscript:alert(1)>)',
    '[x]( javascript:alert(1) )',
    '[x](\\javascript:alert(1))',
    '[x](javascript\\:alert(1))',
    '[x](%6Aavascript:alert(1))',
    '[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
    '[x](DATA:text/html,<script>alert(1)</script>)',
    '[x](vbscript:msgbox(1))',
    '[x](VBScript:msgbox(1))',
    '[x](file:///etc/passwd)',
    '[x](blob:https://a.test/1)',
    '<javascript:alert(1)>',
    '<JAVASCRIPT:alert(1)>',
    '<data:text/html,x>',
    '<vbscript:msgbox(1)>',
    '[x][ref]\n\n[ref]: javascript:alert(1)',
    '[ref]\n\n[ref]: <vbscript:msgbox(1)> "title"',
    '![x](javascript:alert(1))',
    '![x](data:image/svg+xml,<svg onload=alert(1)>)',
    '[![x](javascript:alert(1))](javascript:alert(2))',
    '**[x](javascript:alert(1))**',
    '> - [x](javascript:alert(1))',
    '| a |\n| - |\n| [x](javascript:alert(1)) |',
    '[x](javascript:alert(1) "title")',
  ])('never links to a script or data URL: %s', (markdown) => {
    const container = renderMarkdown(markdown);
    expectSafe(container);
    for (const link of container.querySelectorAll('a')) {
      expect(link.getAttribute('href')).not.toMatch(/script|data:|vbscript|file:|blob:/i);
    }
  });

  it('keeps link titles as attribute text', () => {
    const container = renderMarkdown(
      '[x](https://a.test "\\" onmouseover=\\"alert(1)") [y](https://b.test \'<script>\')',
    );
    expectSafe(container);
    expect(screen.getByRole('link', { name: 'x' }).getAttribute('title')).toBe('" onmouseover="alert(1)');
    expect(screen.getByRole('link', { name: 'y' }).getAttribute('title')).toBe('<script>');
  });

  it('drops classes the input tries to set, except a fence language', () => {
    const container = renderMarkdown('```fixed inset-0 bg-danger-button\nx\n```\n\n```"><script>\ny\n```');
    expectSafe(container);
    expect([...screen.getByText('x').classList]).toContain('language-fixed');
    expect([...screen.getByText('x').classList]).not.toContain('fixed');
    expect(screen.getByText('y').className).not.toContain('script');
  });

  it('survives deeply nested constructs', () => {
    const container = renderMarkdown(`${'> '.repeat(200)}${'- '.repeat(50)}${'*'.repeat(500)}x${'['.repeat(500)}`);
    expectSafe(container);
  });
});

describe('safeUrl', () => {
  it.each([
    ['https://a.test/x?y=1#z', true],
    ['http://a.test', true],
    ['mailto:ana@example.com', true],
    ['/acme/WEB-42', true],
    ['#section', true],
    ['?q=a:b', true],
    ['WEB-42', true],
    ['path/with:colon', true],
    ['javascript:alert(1)', false],
    [' javascript:alert(1)', false],
    ['\u0000javascript:alert(1)', false],
    ['java\nscript:alert(1)', false],
    ['data:text/html,x', false],
    ['vbscript:x', false],
    ['ftp://a.test', false],
  ])('%j is kept: %s', (url, kept) => {
    expect(safeUrl(url)).toBe(kept ? url : '');
  });
});

describe('Markdown mentions (P9)', () => {
  afterEach(cleanup);

  const ana = '0193f800-0000-7000-8000-00000000000a';
  const ben = '0193f800-0000-7000-8000-00000000000b';
  const names = { [ana]: 'Ana Smith' };
  const textOf = (container: HTMLElement) => container.textContent?.replace(/\s+/g, ' ').trim();
  const mentions = (markdown: string, known: Record<string, string> = names) =>
    render(<Markdown mentions={known}>{markdown}</Markdown>).container;

  it('shows the current name, not the typed one, as text that goes nowhere', () => {
    const container = mentions(`Hi [@Old name](mention:${ana}), please look.`);
    expect(container.textContent).toBe('Hi @Ana Smith, please look.');
    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('[href]')).toBeNull();
    expectSafe(container);
  });

  it('draws a mention as a chip (#438): the name on a tinted fill, not focusable, no role, its text is its name', () => {
    const container = mentions(`Hi [@Old name](mention:${ana})`);
    const chip = container.querySelector('p > span') as HTMLElement;
    expect(chip.textContent).toBe('@Ana Smith');
    for (const name of ['bg-surface-selected', 'text-accent-text', 'rounded-xs', 'font-medium']) {
      expect(chip.classList.contains(name)).toBe(true);
    }
    expect(chip.getAttribute('role')).toBeNull();
    expect(chip.getAttribute('tabindex')).toBeNull();
    expect(container.querySelector('p')?.getAttribute('tabindex')).toBeNull();
  });

  it('stays a mention when the name has a backtick and the text around it has one too', () => {
    const written = formatMention('O`Brien', ana);
    for (const markdown of [`${written} runs \`pnpm check\``, `Press \` then ask ${written}.`]) {
      const container = mentions(markdown);
      expect(textOf(container)).toContain('@Ana Smith');
      expect(container.textContent).not.toContain('mention:');
      cleanup();
    }
  });

  it('shows "Unknown person" for an id the copy does not know, and when no names are given', () => {
    expect(mentions(`[@Ben](mention:${ben})`).textContent).toBe('@Unknown person');
    expect(mentions(`[@Ana](mention:${ana})`, {}).textContent).toBe('@Unknown person');
    expect(renderMarkdown(`[@Ana](mention:${ana})`).textContent).toBe('@Unknown person');
  });

  it('finds a name for an id in upper case, in a list, a heading, a quote and bold', () => {
    const container = mentions(
      [`- [@x](mention:${ana.toUpperCase()})`, '', `# [@x](mention:${ana})`, '', `> **[@x](mention:${ana})**`].join(
        '\n',
      ),
    );
    expect(textOf(container)).toBe('@Ana Smith @Ana Smith @Ana Smith');
    expect(container.querySelector('a')).toBeNull();
  });

  it('keeps the name as text: nothing a person is called becomes markup', () => {
    const hostile = {
      [ana]: '<img src=x onerror=alert(1)><script>alert(1)</script>"><a href="javascript:alert(1)">x</a>',
    };
    const container = mentions(`[@Ana](mention:${ana})`, hostile);
    expect(container.textContent).toBe(`@${hostile[ana]}`);
    expect(container.querySelector('img, script, a, [onerror]')).toBeNull();
    expect(container.innerHTML).not.toContain('<script');
    expectSafe(container);
  });

  it('never shows what the writer typed as the name, hostile or not', () => {
    const container = mentions(`[@<img src=x onerror=alert(1)>**bold**](mention:${ana})`);
    expect(container.textContent).toBe('@Ana Smith');
    expect(container.querySelector('img, strong, script')).toBeNull();
    expectSafe(container);
  });

  it('is not a mention when the id is not a user id: it is a link with no target, whatever follows `mention:`', () => {
    for (const target of [
      'javascript:alert(1)',
      `javascript:alert(1)//${ana}`,
      'abc',
      '',
      `${ana}x`,
      `${ana}/../../x`,
      `${ana}?x=1`,
      `${ana}#x`,
      `data:text/html,${ana}`,
    ]) {
      const container = mentions(`[@Ana](mention:${target})`);
      expect(container.querySelector('[href]'), target).toBeNull();
      expect(container.textContent, target).toBe('@Ana');
      expectSafe(container);
    }
  });

  it('is not a mention in an image, in code, or when the scheme only looks like it', () => {
    const image = mentions(`![@Ana](mention:${ana})`);
    expect(image.querySelector('img, [href], [src]')).toBeNull();
    expect(image.textContent).toBe('@Ana');

    const code = mentions(`\`[@Ana](mention:${ana})\``);
    expect(code.querySelector('code')?.textContent).toBe(`[@Ana](mention:${ana})`);

    const other = mentions(`[x](https://example.com/mention:${ana}) [y](Mention:${ana})`);
    expect(textOf(other)).toBe('x y');
    expect(other.querySelectorAll('a')).toHaveLength(1);
    expect(other.querySelector('a')?.getAttribute('href')).toBe(`https://example.com/mention:${ana}`);
  });

  it('shows a reference-style mention as the person too, and not its typed label', () => {
    const container = mentions(`[typed][1] and [@ana]\n\n[1]: mention:${ana}\n[@ana]: mention:${ana}`);
    expect(container.textContent).toBe('@Ana Smith and @Ana Smith');
    expect(container.querySelector('[href]')).toBeNull();
  });

  it('names the person a link goes to, however its target is written', () => {
    const elsewhere = 'https://example.com/';
    for (const definitions of [
      [`[1]: mention:${ana}`],
      [`> [1]: mention:${ana}`],
      [`[1]: mention:${ana}`, `[1]: mention:${ben}`],
      [`[1]: mention:${ana}`, `[1]: ${elsewhere}`],
      [`[1]: mention:${ana}`, '[1]: <>'],
    ]) {
      // With and without an inline mention of the same person.
      const text = `[typed][1] [1][] and [1]\n\n${definitions.join('\n')}`;
      for (const markdown of [text, `[@x](mention:${ana}) ${text}`]) {
        const container = mentions(markdown);
        expect(container.textContent, markdown).toContain('@Ana Smith @Ana Smith and @Ana Smith');
        expect(container.textContent, markdown).not.toContain('typed');
        expect(container.querySelector('a, [href]'), markdown).toBeNull();
        cleanup();
      }
    }
  });

  it('makes no mention of a link that goes elsewhere', () => {
    for (const target of ['https://example.com/', '<>']) {
      const container = mentions(`[typed][1]\n\n[1]: ${target}\n[1]: mention:${ana}`);
      expect(container.textContent, target).toBe('typed');
      expect(container.querySelector('.bg-surface-selected'), target).toBeNull();
      cleanup();
    }
  });

  it('shows no title the writer gave a mention', () => {
    for (const markdown of [
      `[x](mention:${ana} "typed")`,
      `[@x](mention:${ana}) [y][1]\n\n[1]: mention:${ana} "typed"`,
    ]) {
      const container = mentions(markdown);
      expect(container.querySelector('[title]'), markdown).toBeNull();
      expect(container.textContent, markdown).not.toContain('typed');
      cleanup();
    }
  });

  it('is a chip only when the server tells the person, else the name as text', () => {
    for (const markdown of [
      `[x](mention&#58;${ana})`,
      `[x](mention\\:${ana})`,
      `[x](<mention:${ana}>)`,
      `[x](mention:${ana} "title")`,
      `[x]( mention:${ana})`,
      `[x][1]\n\n[1]: mention:${ana}`,
    ]) {
      expect(parseMentions(markdown), markdown).toEqual([]);
      const container = mentions(markdown);
      expect(container.textContent, markdown).toBe('@Ana Smith');
      expect(container.querySelector('.bg-surface-selected, a, [href]'), markdown).toBeNull();
      cleanup();
    }
  });

  it('leaves other links as they were', () => {
    const container = mentions(`[site](https://example.com) and [@Ana](mention:${ana})`);
    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('rel')).toContain('noopener');
    expect(container.textContent).toBe('site and @Ana Smith');
  });
});
