import { describe, expect, it } from 'vitest';
import { checkPullRequestBody } from './check.ts';
import { main } from './main.ts';

const passes = (body: string) => checkPullRequestBody(body).ok;

describe('the pull request body check', () => {
  it.each([
    ['a Thrustq key', 'Adds the filter.\n\nWEB-42'],
    ['a key with a long prefix and many digits', 'See PLATF-1234 for context'],
    ['a key in the middle of a sentence', 'This is for API-7, as agreed.'],
    ['a key in parentheses', 'Search (APP-12) now covers comments.'],
    ['Closes #408', 'Closes #408'],
    ['closes in lower case', 'closes #7'],
    ['Fixes', 'Fixes #12 and tidies up'],
    ['Resolved', 'Resolved #3'],
    ['Part of', 'Part of #403'],
    ['a colon after the keyword', 'Closes: #12'],
    ['a colon after Part of', 'Part of: #12'],
    ['a reference with owner and repo', 'Closes Hagrid862/Thrustq#12'],
    ['No issue', 'No issue'],
    ['no issue in lower case, inside a sentence', 'Typo fix, no issue for it.'],
  ])('passes %s', (_name, body) => {
    expect(passes(body)).toBe(true);
  });

  it.each([
    ['an empty body', ''],
    ['text with no issue', 'Adds a filter to the list.'],
    ['a bare number sign', 'Related to #12'],
    ['a keyword with no number', 'Closes #'],
    ['Refs is not a closing keyword', 'Refs #12'],
    ['words between keyword and number', 'Fixes the #12 thing'],
    ['a one-letter prefix', 'A-1 is not a key'],
    ['a six-letter prefix', 'ABCDEF-12 is not a key'],
    ['a lower case key', 'web-42'],
    ['a key with no number', 'WEB-'],
    ['the word issue alone', 'Fixes the issue with the list'],
    ['"no issues" is not "No issue"', 'There are no issues with this'],
    ['a key glued to letters', 'XWEB-42Y'],
  ])('fails %s', (_name, body) => {
    expect(passes(body)).toBe(false);
  });

  it('says what it found, so the log shows why a body passed', () => {
    expect(checkPullRequestBody('Closes #5 and WEB-9')).toEqual({ ok: true, found: 'Thrustq key WEB-9' });
    expect(checkPullRequestBody('Closes #5')).toEqual({ ok: true, found: 'GitHub reference "Closes #5"' });
    expect(checkPullRequestBody('No issue')).toEqual({ ok: true, found: '"No issue"' });
  });

  it('knows its limit: UTF-8 and SHA-256 look like keys', () => {
    expect(passes('Switches the file to UTF-8.')).toBe(true);
    expect(passes('Hashes with SHA-256.')).toBe(true);
  });
});

describe('the command', () => {
  it('exits 0 and says what it found when the body names an issue', () => {
    const lines: string[] = [];
    expect(main({ PR_BODY: 'Fixes the list.\n\nWEB-42' }, (l) => lines.push(l))).toBe(0);
    expect(lines).toEqual(['Pull request check passed: Thrustq key WEB-42.']);
  });

  it('exits 1 and tells what to add when it does not', () => {
    const lines: string[] = [];
    expect(main({ PR_BODY: 'Just a change' }, (l) => lines.push(l))).toBe(1);
    expect(lines.join('\n')).toContain('No issue');
    expect(lines.join('\n')).toContain('WEB-42');
  });

  it('treats a missing or empty body as no issue (GitHub sends null for an empty body)', () => {
    expect(main({}, () => {})).toBe(1);
    expect(main({ PR_BODY: '' }, () => {})).toBe(1);
  });
});
