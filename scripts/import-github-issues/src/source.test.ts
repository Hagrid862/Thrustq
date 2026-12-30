import { describe, expect, it } from 'vitest';
import { readGitHub } from './github.ts';
import { headerLine } from './plan.ts';
import { githubSource, repoUrlOf } from './source.ts';
import { comment, data, issue, MAPPING, REPO } from './test-support.ts';
import { idempotencyKey } from './thrustq.ts';

// The GitHub side of the core: the plan in the shape the core takes. The run itself is tested in import.test.ts.

describe('the native parent', () => {
  const api = 'https://api.github.com/repos';
  const row = (number: number, parent?: string) => ({
    number,
    repository_url: `${api}/Acme/App`,
    ...(parent ? { parent_issue_url: `${api}/${parent}` } : {}),
  });

  it('is taken only from this repository: a number elsewhere is another issue', async () => {
    const rows = [row(1), row(2, 'acme/app/issues/1'), row(3, 'Acme/Other/issues/1'), row(4, 'Other/App/issues/1')];
    const read = await readGitHub(
      async (args) => JSON.stringify([args.at(-1)?.includes('comments') ? [] : rows]),
      REPO,
    );
    expect(read.issues.map((entry) => entry.parentNumber)).toEqual([null, 1, null, null]);
  });
});

describe('the GitHub source', () => {
  const source = (issues = [issue(1), issue(2, { parentNumber: 1 })]) =>
    githubSource(REPO, data(issues, [comment(5, 2)], 2), MAPPING);

  it('keeps the keys it had before the core', () => {
    expect(idempotencyKey(REPO, 'i1')).toMatch(/^gh-import-[0-9a-f]{12}-i1$/);
    expect(source().keyPrefix).toBe('gh-import');
    expect(source().scope).toBe(REPO);
  });

  it('knows its own headers, and only those of its repository', () => {
    const own = headerLine(`${repoUrlOf(REPO)}/issues/42`, 42);
    expect(source().refOfHeader(`${own}\n\nbody`)).toBe('42');
    expect(source().refOfHeader(headerLine('https://github.com/other/repo/issues/42', 42))).toBeNull();
    expect(source().refOfHeader('No header')).toBeNull();
    expect(source().labelOf('42')).toBe('#42');
  });

  it('hands the core the structure, the labels with their colours and the comments with their marker', () => {
    const planned = githubSource(
      REPO,
      data(
        [issue(1, { labels: [{ name: 'backend', color: 'd73a4a' }] }), issue(2, { parentNumber: 1 })],
        [comment(5, 2)],
      ),
      MAPPING,
    ).issues;
    expect(planned.map((entry) => [entry.ref, entry.parentRef, entry.projectKey])).toEqual([
      ['1', null, 'backend'],
      ['2', '1', null],
    ]);
    expect(planned[0]?.labels).toEqual([{ name: 'backend', color: 'red' }]);
    expect(planned[1]?.comments[0]?.body.startsWith(planned[1]?.comments[0]?.marker ?? '?')).toBe(true);
    expect(planned[1]?.sampleNote).toBe(', GitHub parent #1');
    // GitHub has no priority: the core must not send one.
    expect(planned.every((entry) => !('priority' in entry))).toBe(true);
  });

  it('reports what GitHub had in one line', () => {
    expect(source().summary).toBe(
      'GitHub: 2 issues (2 open, 0 closed as completed, 0 closed as not planned), 1 comment; 2 pull requests left out',
    );
  });
});
