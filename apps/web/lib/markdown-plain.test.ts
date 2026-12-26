import { describe, expect, it } from 'vitest';
import { plainMarkdown } from './markdown-plain';

const plain = (text: string) => plainMarkdown(text).replace(/\s+/g, ' ').trim();

describe('plainMarkdown', () => {
  it('keeps the words and drops the marks', () => {
    expect(plain('## Steps\n\n- [x] **Open** the `board`\n2. ~~Then~~ *close* it\n> Note')).toBe(
      'Steps Open the board Then close it Note',
    );
  });

  it('keeps the text of links, images and mentions', () => {
    expect(plain('See [the guide](https://example.com/a_b) and ![a chart](x.png), [@Ana](mention:1)')).toBe(
      'See the guide and a chart, @Ana',
    );
  });

  it('drops code fences, rules and table lines', () => {
    expect(plain('```ts\nconst a = 1;\n```\n\n---\n\n| A | B |\n| --- | --- |\n| c | d |')).toBe(
      'const a = 1; A B c d',
    );
  });

  it('leaves names with underscores and a lone asterisk', () => {
    expect(plain('set_issue_status takes 2 * 3 and a[0]')).toBe('set_issue_status takes 2 * 3 and a[0]');
  });
});
