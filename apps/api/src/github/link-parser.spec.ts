import { describe, expect, it } from 'vitest';
import { commitReferences, pullRequestReferences } from './link-parser.js';

const options = { issueUrlBase: 'https://app.thrustq.test/acme/issue/' };

const fromDescription = (body: string) => {
  const read = pullRequestReferences({ title: '', body, branch: 'main' }, options);
  return Object.fromEntries(read.links);
};

describe('pull request references', () => {
  it('links an ID in the branch name or the title without a magic word, as closing', () => {
    const read = pullRequestReferences(
      { title: 'Filter chips (web-7)', body: '', branch: 'kim/api-12-filter-chips' },
      options,
    );
    expect(Object.fromEntries(read.links)).toEqual({ 'API-12': 'closes', 'WEB-7': 'closes' });
  });

  it('links nothing from a description without a magic word', () => {
    expect(fromDescription('Looks like WEB-1 and https://app.thrustq.test/acme/issue/WEB-2')).toEqual({});
  });

  it.each(['close', 'Closes', 'FIXED', 'fixes:', 'resolving', 'completes', 'implements', 'thrustq issue'])(
    'reads %s as closing',
    (word) => {
      expect(fromDescription(`${word} WEB-1`)).toEqual({ 'WEB-1': 'closes' });
    },
  );

  it.each(['ref', 'refs', 'references', 'part of', 'Part  Of', 'contributes to', 'toward', 'towards'])(
    'reads %s as non-closing',
    (word) => {
      expect(fromDescription(`${word} WEB-1`)).toEqual({ 'WEB-1': 'contributes' });
    },
  );

  it.each(['relates to', 'related to'])('reads %s as related', (word) => {
    expect(fromDescription(`${word} WEB-1`)).toEqual({ 'WEB-1': 'related' });
  });

  it('reads a list of IDs after one magic word', () => {
    expect(fromDescription('Fixes WEB-123, API-5, and WEB-256 & OPS-1 and OPS-2\nsomething WEB-9')).toEqual({
      'WEB-123': 'closes',
      'API-5': 'closes',
      'WEB-256': 'closes',
      'OPS-1': 'closes',
      'OPS-2': 'closes',
    });
  });

  it('reads the address of an issue after a magic word, bare or in a Markdown link', () => {
    const body = 'Fixes https://app.thrustq.test/acme/issue/WEB-4/a-title\nPart of [WEB-5](https://example.test/x)';
    expect(fromDescription(body)).toEqual({ 'WEB-4': 'closes', 'WEB-5': 'contributes' });
  });

  it('ignores the address of an issue of another workspace', () => {
    expect(fromDescription('Fixes https://app.thrustq.test/other/issue/WEB-4')).toEqual({});
  });

  it('lets a magic word say more than the branch name', () => {
    const read = pullRequestReferences({ title: 'WEB-1', body: 'part of WEB-1', branch: 'web-1' }, options);
    expect(Object.fromEntries(read.links)).toEqual({ 'WEB-1': 'contributes' });
  });

  it('keeps the strongest relation of an ID named twice', () => {
    expect(fromDescription('relates to WEB-1\nfixes WEB-1\nref WEB-1')).toEqual({ 'WEB-1': 'closes' });
  });

  it.each(['skip', 'ignore'])('unlinks with %s, whatever else names the ID', (word) => {
    const read = pullRequestReferences({ title: 'WEB-1', body: `${word} WEB-1`, branch: 'web-1-x' }, options);
    expect(read.links.size).toBe(0);
    expect([...read.skipped]).toEqual(['WEB-1']);
  });

  it('does not read comments or code', () => {
    const body = '<!-- Fixes WEB-1 -->\n```\nfixes WEB-2\n```\nUse `fixes WEB-3` like this\n<!-- fixes WEB-4';
    expect(fromDescription(body)).toEqual({});
  });

  it('takes a comment or a fence named in code for code, so what follows is read', () => {
    expect(fromDescription('Strips `<!--` and `-->`.\nFixes WEB-1')).toEqual({ 'WEB-1': 'closes' });
    expect(fromDescription('Strips `<!--` comments.\nFixes WEB-2')).toEqual({ 'WEB-2': 'closes' });
  });

  it('does not find a word or an ID inside another', () => {
    expect(fromDescription('prefixes WEB-1, hotfix-WEB-2, fixes WEB-3abc, fixes TOOLONGX-1, fixes WEB-0')).toEqual({});
    const read = pullRequestReferences({ title: 'utf-8abc and XWEB-12345678901', body: '', branch: 'x' }, options);
    expect(read.links.size).toBe(0);
  });

  it('reads a hostile description quickly', () => {
    const started = performance.now();
    fromDescription(`fixes${' '.repeat(90_000)}`);
    fromDescription(`fixes WEB-1${', '.repeat(40_000)}`);
    fromDescription('<!--'.repeat(20_000));
    fromDescription('fixes '.repeat(15_000));
    fromDescription('`'.repeat(90_000));
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('commit references', () => {
  it('needs a magic word', () => {
    expect(commitReferences('WEB-1: tidy up', options).links.size).toBe(0);
    expect(Object.fromEntries(commitReferences('tidy up\n\nFixes WEB-1', options).links)).toEqual({
      'WEB-1': 'closes',
    });
  });
});
