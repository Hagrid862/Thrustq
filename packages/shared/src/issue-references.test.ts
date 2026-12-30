import { describe, expect, it } from 'vitest';
import { isTypingIssueKey, referencedIssueKeys } from './issue-references.js';

describe('referencedIssueKeys', () => {
  it('takes each ID written in prose once', () => {
    expect(referencedIssueKeys('Like WEB-4 and **API-12**, and WEB-4 again.\n- (OPS-1)')).toEqual([
      'WEB-4',
      'API-12',
      'OPS-1',
    ]);
  });

  it('leaves what is not an ID', () => {
    expect(referencedIssueKeys('web-4 XWEB-4x WEB-0 A-1 TOOLONG-1 re-WEB-4 WEB-4-2')).toEqual([]);
  });

  it('leaves code, links and addresses', () => {
    const text = [
      'See `WEB-1` and ``a ` WEB-2``.',
      '```sh',
      'echo WEB-3',
      '```',
      '~~~~',
      '~~~',
      'WEB-4',
      '~~~~',
      '[WEB-5](https://jira.example/WEB-5) ![WEB-6](/api/attachments/x)',
      'https://jira.example/browse/WEB-7',
      'But WEB-8.',
    ].join('\n');
    expect(referencedIssueKeys(text)).toEqual(['WEB-8']);
  });

  it('reads an unclosed backtick as text, and a long run of them quickly', () => {
    expect(referencedIssueKeys('a ` WEB-1')).toEqual(['WEB-1']);
    const started = performance.now();
    referencedIssueKeys(`${'` '.repeat(50_000)}${'['.repeat(100_000)}${'](x'.repeat(30_000)}`);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('isTypingIssueKey', () => {
  const at = (text: string, saved = '') => isTypingIssueKey(text.replace('|', ''), text.indexOf('|'), saved);

  it('is true with the caret right after an ID the saved text does not name', () => {
    expect(at('see WEB-1|')).toBe(true);
    expect(at('see WEB-1| for more')).toBe(true);
  });

  it('is false once the ID is written, or was there already', () => {
    expect(at('see WEB-1 |')).toBe(false);
    expect(at('see WEB-1|2')).toBe(false);
    expect(at('see WEB-1|', 'see WEB-1')).toBe(false);
    expect(at('nothing named|')).toBe(false);
  });
});
