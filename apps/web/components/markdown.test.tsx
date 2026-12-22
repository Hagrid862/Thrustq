// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { formatMention } from '@thrustq/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { slowdown, timeCalibration } from '../lib/testing/budget';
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
]);

function renderMarkdown(markdown: string) {
  return render(<Markdown>{markdown}</Markdown>).container;
}

/** Fails on any element, attribute or URL the renderer must never produce. */
function expectSafe(container: HTMLElement) {
  for (const element of container.querySelectorAll('*')) {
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
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([true, false]);
    expect(boxes.every((box) => (box as HTMLInputElement).disabled)).toBe(true);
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

  it('shows footnotes as the text that was written', () => {
    const container = renderMarkdown('Claim[^1].\n\n[^1]: Source.');
    expect(container.textContent).toContain('Claim[^1].');
    expect(container.textContent).toContain('[^1]: Source.');
    expect(container.querySelector('sup, section, [id]')).toBeNull();
  });

  it('adds layout classes', () => {
    const container = render(<Markdown className="mt-8">text</Markdown>).container;
    expect(container.firstElementChild?.classList.contains('mt-8')).toBe(true);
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

    renderToStaticMarkup(<Markdown>{markdown}</Markdown>); // warm-up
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
    for (const name of ['bg-surface-selected', 'text-accent-text', 'rounded-4', 'font-medium']) {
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

  it('leaves other links as they were', () => {
    const container = mentions(`[site](https://example.com) and [@Ana](mention:${ana})`);
    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('rel')).toContain('noopener');
    expect(container.textContent).toBe('site and @Ana Smith');
  });
});
