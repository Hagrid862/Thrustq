import { describe, expect, it } from 'vitest';
import {
  clip,
  commentLinePattern,
  escapeRegExp,
  existingQuery,
  headerLine,
  labelColor,
  parseHeader,
  parseMapping,
} from './text.ts';

describe('the header that is the identity', () => {
  const url = 'https://linear.app/acme/issue/ENG-42';

  it('reads back what headerLine wrote, for any source and any kind of id', () => {
    expect(parseHeader('Linear', `${headerLine('Linear', 'ENG-42', url)}\n\n- Opened 2026-12-01`)).toEqual({
      id: 'ENG-42',
      url,
    });
    expect(parseHeader('GitHub', headerLine('GitHub', '#7', 'https://github.com/a/b/issues/7'))).toEqual({
      id: '#7',
      url: 'https://github.com/a/b/issues/7',
    });
  });

  it('is the header of one source only, and only as the first line', () => {
    expect(parseHeader('Jira', headerLine('Linear', 'ENG-42', url))).toBeNull();
    expect(parseHeader('Linear', `Notes\n${headerLine('Linear', 'ENG-42', url)}`)).toBeNull();
    expect(parseHeader('Linear', 'Imported from Linear ENG-42')).toBeNull();
    expect(parseHeader('Linear', '')).toBeNull();
  });

  it('takes a source name with characters a pattern would read as syntax', () => {
    expect(parseHeader('Jira (cloud)', headerLine('Jira (cloud)', 'P-1', url))?.id).toBe('P-1');
    expect(parseHeader('Jira (cloud)', headerLine('Jira Xcloud', 'P-1', url))).toBeNull();
  });

  it('says what to search for to find the issues an earlier run made', () => {
    expect(existingQuery('Linear')).toBe('Imported from Linear');
    expect(headerLine('Linear', 'ENG-42', url).startsWith(existingQuery('Linear'))).toBe(true);
  });
});

describe('the first line of a comment', () => {
  const link = 'https://linear.app/acme/issue/ENG-1#comment-a1';
  const line = `**Ada** commented on 2026-12-01 · [Linear](${link})`;
  const pattern = commentLinePattern('Linear', escapeRegExp(link));

  it('is recognised as the whole line only, not as a part of another', () => {
    expect(pattern.test(line)).toBe(true);
    expect(pattern.test(`> ${line}`)).toBe(false);
    expect(pattern.test(`${line}, as said above`)).toBe(false);
  });
});

describe('text and colours', () => {
  it('cuts by code points with an ellipsis', () => {
    expect(clip('abc', 3)).toBe('abc');
    expect(clip('abcd', 3)).toBe('ab…');
    expect(clip('😀😀😀', 2)).toBe('😀…');
  });

  it('gives a label the colour of its hue, and blue to grey and to what is not a colour', () => {
    expect(labelColor('d73a4a')).toBe('red');
    expect(labelColor('#0e8a16')).toBe('green');
    expect(labelColor('fbca04')).toBe('orange');
    expect(labelColor('cccccc')).toBe('blue');
    expect(labelColor('not a colour')).toBe('blue');
  });

  it('checks the mapping file and says everything wrong with it at once', () => {
    expect(parseMapping({ triageTeam: ' Core ', projects: { backend: 'API' } })).toEqual({
      triageTeam: 'Core',
      projects: { backend: 'API' },
    });
    expect(() => parseMapping({ projects: [], extra: 1 })).toThrow(/triageTeam.*projects.*unknown key "extra"/);
  });
});
