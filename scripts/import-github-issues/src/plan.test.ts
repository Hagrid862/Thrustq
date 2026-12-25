import { describe, expect, it } from 'vitest';
import {
  buildPlan,
  clip,
  commentBody,
  describe as describeIssue,
  headerLine,
  importStatus,
  isImportOf,
  labelColor,
  parseHeader,
  parseMapping,
  TITLE_MAX,
} from './plan.ts';
import { comment, issue, MAPPING, REPO } from './test-support.ts';

const URL_OF = `https://github.com/${REPO}`;

describe('status', () => {
  it('maps open to todo, not planned to canceled, duplicate to duplicate, every other closed issue to done', () => {
    expect(importStatus({ state: 'open', stateReason: null })).toBe('todo');
    expect(importStatus({ state: 'open', stateReason: 'reopened' })).toBe('todo');
    expect(importStatus({ state: 'closed', stateReason: 'completed' })).toBe('done');
    expect(importStatus({ state: 'closed', stateReason: null })).toBe('done');
    expect(importStatus({ state: 'closed', stateReason: 'not_planned' })).toBe('canceled');
    expect(importStatus({ state: 'closed', stateReason: 'duplicate' })).toBe('duplicate');
  });
});

describe('label colours', () => {
  it('gives the nearest of the five colours and the same one every time', () => {
    expect(labelColor('d73a4a')).toBe('red');
    expect(labelColor('#0052cc')).toBe('blue');
    expect(labelColor('5319e7')).toBe('purple');
    expect(labelColor('6a737d')).toBe('blue');
    expect(labelColor('fbca04')).toBe('orange');
    expect(labelColor('0e8a16')).toBe('green');
    expect(labelColor('D73A4A')).toBe(labelColor('d73a4a'));
  });

  it('falls back to blue for something that is not a colour', () => {
    expect(labelColor('')).toBe('blue');
    expect(labelColor('not-a-colour')).toBe('blue');
  });
});

describe('the mapping file', () => {
  it('accepts a team and projects', () => {
    expect(parseMapping({ triageTeam: ' Core ', projects: { backend: ' API ' } })).toEqual({
      triageTeam: 'Core',
      projects: { backend: 'API' },
    });
  });

  it('says everything that is wrong at once', () => {
    expect(() => parseMapping({ projects: { a: '' }, extra: 1 })).toThrow(
      /"triageTeam" must be.*"projects.a" must be a name.*unknown key "extra"/,
    );
    expect(() => parseMapping(null)).toThrow(/not valid/);
    expect(() => parseMapping({ triageTeam: 'Core', projects: [] })).toThrow(/"projects" must map/);
  });
});

describe('the header', () => {
  it('is found again by its first line, for this repository only', () => {
    const description = describeIssue(URL_OF, issue(12), []);
    expect(description.split('\n')[0]).toBe(headerLine(`${URL_OF}/issues/12`, 12));
    expect(parseHeader(description, URL_OF)).toBe(12);
    // GitHub takes the repository in any letter case, so an earlier run may have written it another way.
    expect(parseHeader(description, URL_OF.toUpperCase())).toBe(12);
    expect(parseHeader(description, 'https://github.com/other/repo')).toBeNull();
    expect(parseHeader('Imported from GitHub #12 · https://github.com/acme/widgets/issues/13', URL_OF)).toBeNull();
    expect(parseHeader('Just text', URL_OF)).toBeNull();
    expect(parseHeader('', URL_OF)).toBeNull();
  });

  it('keeps the body as it is, says who opened it and when it was closed and why', () => {
    const body = '# Title\n\n- [ ] a task\n\n```ts\nconst x = 1;\n```';
    const description = describeIssue(
      URL_OF,
      issue(7, {
        body,
        closedAt: '2026-12-05T10:00:00Z',
        state: 'closed',
        stateReason: 'not_planned',
        assignees: ['bob'],
      }),
      [3, 1],
    );
    expect(description).toContain('- Opened 2026-12-01 by @ada');
    expect(description).toContain('- Closed 2026-12-05 as not planned');
    expect(description).toContain('- GitHub parents: #3 › #1');
    expect(description).toContain('- Assignees: @bob');
    expect(description.endsWith(`\n\n---\n\n${body}`)).toBe(true);
  });

  it('is only the header for an empty body', () => {
    expect(describeIssue(URL_OF, issue(1, { body: '  \n' }), [])).not.toContain('---');
  });
});

describe('comments', () => {
  it('names the author and links the original, and is recognised again', () => {
    const one = comment(5, 1, 'Looks good');
    const body = commentBody(one);
    expect(body).toBe(
      '**@grace** commented on 2026-12-02 · [GitHub](https://github.com/acme/widgets/issues/1#issuecomment-5)\n\nLooks good',
    );
    expect(isImportOf(body, one)).toBe(true);
    expect(isImportOf(body, comment(6, 1))).toBe(false);
    expect(isImportOf('someone typed this', one)).toBe(false);
  });

  it('is never empty, even for a comment without text', () => {
    expect(commentBody(comment(1, 1, '  ')).trim().length).toBeGreaterThan(0);
  });
});

describe('clip', () => {
  it('cuts a long text to the limit with an ellipsis and leaves a short one alone', () => {
    expect(clip('abc', 5)).toBe('abc');
    expect(clip('abcdef', 5)).toBe('abcd…');
    expect([...clip('😀'.repeat(300), TITLE_MAX)]).toHaveLength(TITLE_MAX);
  });
});

describe('the plan', () => {
  // The shape of the real repository: 1 > 2 > 3 > 4 (four levels), a sibling 5 under 2, and a loose issue 9.
  const chain = [
    issue(1),
    issue(2, { parentNumber: 1 }),
    issue(3, { parentNumber: 2 }),
    issue(4, { parentNumber: 3 }),
    issue(5, { parentNumber: 2 }),
    issue(9),
  ];

  it('keeps the deepest links: an issue with sub-issues is top-level, and its parents are in its header', () => {
    const plan = buildPlan(URL_OF, chain, [], MAPPING);
    const parents = Object.fromEntries(plan.issues.map((entry) => [entry.number, entry.parentNumber]));
    expect(parents).toEqual({ 1: null, 2: null, 3: null, 4: 3, 5: 2, 9: null });
    expect(plan.droppedLinks).toEqual([2, 3]);
    expect(plan.issues.find((entry) => entry.number === 4)?.description).toContain('GitHub parents: #3 › #2 › #1');
    expect(plan.issues.find((entry) => entry.number === 2)?.description).toContain('GitHub parents: #1');
  });

  it('lists a top-level issue and then its sub-issues, so a limit never cuts a child from its parent', () => {
    const order = buildPlan(URL_OF, chain, [], MAPPING).issues.map((entry) => entry.number);
    expect(order).toEqual([1, 2, 5, 3, 4, 9]);
    for (let limit = 1; limit <= order.length; limit++) {
      const prefix = new Set(order.slice(0, limit));
      for (const entry of buildPlan(URL_OF, chain, [], MAPPING).issues.slice(0, limit)) {
        if (entry.parentNumber !== null) expect(prefix.has(entry.parentNumber)).toBe(true);
      }
    }
  });

  it('reads a `Part of #N` line when GitHub has no sub-issue link, and ignores a parent that does not exist', () => {
    const plan = buildPlan(
      URL_OF,
      [
        issue(1),
        issue(2, { body: '> Part of #1 · Order 2 of 5' }),
        issue(3, { body: 'Part of #99' }),
        issue(4, { body: 'Part of #4' }),
      ],
      [],
      MAPPING,
    );
    const parents = Object.fromEntries(plan.issues.map((entry) => [entry.number, entry.parentNumber]));
    expect(parents).toEqual({ 1: null, 2: 1, 3: null, 4: null });
  });

  it('reads a body of blank lines in no time, and finds the line after them', () => {
    const blank = '\n'.repeat(4_000);
    const started = performance.now();
    const plan = buildPlan(URL_OF, [issue(1), issue(2, { body: `${blank}x${blank}  > Part of #1` })], [], MAPPING);
    // The body is read once, not again from every line.
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(plan.issues.find((entry) => entry.number === 2)?.parentNumber).toBe(1);
  });

  it('places a middle sub-issue with no label where its parent goes', () => {
    const [label] = Object.keys(MAPPING.projects);
    const plan = buildPlan(
      URL_OF,
      [
        issue(1, { labels: [{ name: label as string, color: 'ffffff' }] }),
        issue(2, { parentNumber: 1 }),
        issue(3, { parentNumber: 2 }),
      ],
      [],
      MAPPING,
    );
    const placed = Object.fromEntries(plan.issues.map((entry) => [entry.number, entry.projectLabel?.toLowerCase()]));
    // #2 is made top-level (it has a sub-issue), and #3 follows it.
    expect(placed).toEqual({ 1: label?.toLowerCase(), 2: label?.toLowerCase(), 3: undefined });
  });

  it('breaks a loop of parents instead of running for ever', () => {
    const plan = buildPlan(URL_OF, [issue(1, { parentNumber: 2 }), issue(2, { parentNumber: 1 })], [], MAPPING);
    expect(plan.issues).toHaveLength(2);
    expect(plan.issues.filter((entry) => entry.parentNumber === null).length).toBeGreaterThanOrEqual(1);
  });

  it('picks the project from the first label of the mapping, a sub-issue its own too', () => {
    const plan = buildPlan(
      URL_OF,
      [
        issue(1, {
          labels: [
            { name: 'Frontend', color: '0052cc' },
            { name: 'backend', color: '1d76db' },
          ],
        }),
        issue(2, { labels: [{ name: 'frontend', color: '0052cc' }], parentNumber: 1 }),
        issue(3, { labels: [{ name: 'mvp', color: '0e8a16' }] }),
      ],
      [],
      MAPPING,
    );
    const labels = Object.fromEntries(plan.issues.map((entry) => [entry.number, entry.projectLabel]));
    expect(labels).toEqual({ 1: 'backend', 2: 'frontend', 3: null });
  });

  it('gives every issue a title that fits, its status and its comments oldest first', () => {
    const plan = buildPlan(
      URL_OF,
      [issue(1, { title: 'x'.repeat(400), state: 'closed', stateReason: 'not_planned' }), issue(2, { title: ' ' })],
      [comment(1, 1), comment(2, 1), comment(3, 2)],
      MAPPING,
    );
    expect([...(plan.issues[0]?.title ?? '')]).toHaveLength(TITLE_MAX);
    expect(plan.issues[0]?.status).toBe('canceled');
    expect(plan.issues[0]?.comments.map((entry) => entry.id)).toEqual([1, 2]);
    expect(plan.issues[1]?.title).toBe('GitHub issue #2');
  });
});
