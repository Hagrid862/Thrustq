import { describe, expect, it } from 'vitest';
import type { LinearComment, LinearIssue } from './linear.ts';
import {
  buildPlan,
  commentBody,
  commentLine,
  describe as describeIssue,
  headerLine,
  importPriority,
  importStatus,
  parentsToRead,
  parseHeader,
  projectKeyOf,
  relationsOf,
} from './plan.ts';

const issue = (identifier: string, patch: Partial<LinearIssue> = {}): LinearIssue => ({
  id: `id-${identifier}`,
  identifier,
  title: `Title of ${identifier}`,
  description: `Body of ${identifier}`,
  url: `https://linear.app/acme/issue/${identifier}/title`,
  createdAt: '2026-12-01T09:00:00.000Z',
  completedAt: null,
  canceledAt: null,
  archivedAt: null,
  dueDate: null,
  priority: 0,
  estimate: null,
  state: { name: 'Todo', type: 'unstarted' },
  team: { key: 'ENG', name: 'Engineering', private: false },
  project: null,
  cycle: null,
  assignee: null,
  creator: null,
  parentIdentifier: null,
  labels: [],
  relations: [],
  comments: [],
  ...patch,
});

const mapping = { triageTeam: 'Core', projects: { Platform: 'API', MOB: 'WEB', engineering: 'API' } };

describe('state', () => {
  it('maps a state by its type, and a started state named like a review to In Review', () => {
    const status = (name: string, type: string) => importStatus({ name, type }).status;
    expect(status('Backlog', 'backlog')).toBe('backlog');
    expect(status('Todo', 'unstarted')).toBe('todo');
    expect(status('In Progress', 'started')).toBe('in_progress');
    expect(status('In Review', 'started')).toBe('in_review');
    // A word that only contains "review" is not a review state.
    expect(status('In Preview', 'started')).toBe('in_progress');
    expect(status('Code review', 'started')).toBe('in_review');
    expect(status('Peer REVIEW', 'started')).toBe('in_review');
    expect(status('Done', 'completed')).toBe('done');
    expect(status('Reviewed and shipped', 'completed')).toBe('done');
    expect(status('Canceled', 'canceled')).toBe('canceled');
    expect(status('Duplicate', 'canceled')).toBe('canceled');
    // Linear also has a state type of its own for duplicates.
    expect(importStatus({ name: 'Duplicate', type: 'duplicate' })).toEqual({ status: 'duplicate', guessed: false });
  });

  it('keeps Triage, and puts a type it does not know in Backlog and says it guessed', () => {
    expect(importStatus({ name: 'Triage', type: 'triage' })).toEqual({ status: 'triage', guessed: false });
    expect(importStatus({ name: 'Paused', type: 'paused' })).toEqual({ status: 'backlog', guessed: true });
    expect(importStatus({ name: 'Backlog', type: 'backlog' }).guessed).toBe(false);
  });
});

describe('priority', () => {
  it('maps 1 to 4 to urgent, high, medium, low and 0 to none', () => {
    expect([0, 1, 2, 3, 4].map(importPriority)).toEqual(['none', 'urgent', 'high', 'medium', 'low']);
    expect(importPriority(9)).toBe('none');
  });
});

describe('the header', () => {
  it('is Imported from Linear, the identifier and the url, and is read back for the same workspace only', () => {
    const one = issue('ENG-12');
    expect(headerLine(one)).toBe('Imported from Linear ENG-12 · https://linear.app/acme/issue/ENG-12/title');
    expect(parseHeader(describeIssue(one, []), 'acme')).toBe('ENG-12');
    expect(parseHeader(describeIssue(one, []), 'other')).toBeNull();
    // The slug of the title changes with the title, the identifier does not.
    expect(
      parseHeader('Imported from Linear ENG-12 · https://linear.app/acme/issue/ENG-12/new-title\n\nx', 'acme'),
    ).toBe('ENG-12');
    expect(parseHeader('Imported from Linear ENG-12 · https://linear.app/acme/issue/ENG-123/x', 'acme')).toBeNull();
    expect(parseHeader('Imported from Linear ENG-12 · https://linear.app/acme/issue/ENG-12', 'acme')).toBe('ENG-12');
    expect(parseHeader('Imported from GitHub #12 · https://github.com/a/b/issues/12', 'acme')).toBeNull();
    expect(parseHeader('Imported from Linear 12 · https://linear.app/acme/issue/12/x', 'acme')).toBeNull();
    expect(parseHeader('something else', 'acme')).toBeNull();
  });

  it('holds the facts Thrustq has no field for, then the Linear description unchanged', () => {
    const text = describeIssue(
      issue('ENG-1', {
        creator: 'Ada Lovelace',
        completedAt: '2026-12-04T16:00:00.000Z',
        archivedAt: '2026-12-10T10:00:00.000Z',
        state: { name: 'Done', type: 'completed' },
        project: 'Platform',
        assignee: 'Grace Hopper',
        estimate: 5,
        cycle: { number: 3, name: null, startsAt: '2026-11-30T00:00:00.000Z', endsAt: '2026-12-14T00:00:00.000Z' },
        dueDate: '2026-12-20',
        relations: [
          { type: 'blocks', identifier: 'ENG-4' },
          { type: 'blocks', identifier: 'ENG-5' },
          { type: 'blocked_by', identifier: 'ENG-9' },
          { type: 'duplicate_of', identifier: 'ENG-2' },
          { type: 'duplicated_by', identifier: 'ENG-3' },
          { type: 'related', identifier: 'MOB-1' },
          { type: 'related', identifier: 'MOB-1' },
        ],
        description: '## Heading\n\n- [ ] item',
      }),
      ['ENG-100', 'ENG-50'],
    );
    expect(text).toBe(
      [
        'Imported from Linear ENG-1 · https://linear.app/acme/issue/ENG-1/title',
        '',
        '- Opened 2026-12-01 by Ada Lovelace',
        '- Completed 2026-12-04',
        '- Archived in Linear 2026-12-10',
        '- Linear state: Done',
        '- Linear team: Engineering (ENG)',
        '- Linear project: Platform',
        '- Linear parents: ENG-100 › ENG-50',
        '- Assignee: Grace Hopper',
        '- Estimate: 5',
        '- Cycle: Cycle 3 (2026-11-30 to 2026-12-14)',
        '- Due 2026-12-20',
        '- Blocks: ENG-4, ENG-5',
        '- Blocked by: ENG-9',
        '- Duplicate of: ENG-2',
        '- Duplicated by: ENG-3',
        '- Related: MOB-1',
        '',
        '---',
        '',
        '## Heading',
        '',
        '- [ ] item',
      ].join('\n'),
    );
  });

  it('is only the header for an issue with no description, names a cycle by its name, and is cut at the limit', () => {
    const bare = describeIssue(
      issue('ENG-2', { description: '', cycle: { number: 4, name: 'Polish', startsAt: null, endsAt: null } }),
      [],
    );
    expect(bare).not.toContain('---');
    expect(bare.endsWith('- Cycle: Polish')).toBe(true);
    expect([...describeIssue(issue('ENG-3', { description: 'x'.repeat(200_000) }), [])]).toHaveLength(100_000);
  });
});

describe('relations', () => {
  it('are every relation but a similar-issue suggestion', () => {
    expect(
      relationsOf({
        relations: [
          { type: 'blocked_by', identifier: 'ENG-2' },
          { type: 'similar', identifier: 'ENG-3' },
          { type: 'duplicated_by', identifier: 'ENG-4' },
        ],
      }),
    ).toEqual([
      { type: 'blocked_by', ref: 'ENG-2' },
      { type: 'duplicated_by', ref: 'ENG-4' },
    ]);
  });
});

describe('comments', () => {
  const comment = (patch: Partial<LinearComment> = {}): LinearComment => ({
    id: 'c1',
    body: 'Hello',
    createdAt: '2026-12-02T10:15:00.000Z',
    url: 'https://linear.app/acme/issue/ENG-1#comment-c1',
    author: 'Ada Lovelace',
    parentId: null,
    ...patch,
  });

  it('starts with the author and the date, and the first line is the marker the run finds it by', () => {
    expect(commentLine(comment())).toBe(
      '**Ada Lovelace** commented on 2026-12-02 · [Linear](https://linear.app/acme/issue/ENG-1#comment-c1)',
    );
    expect(commentBody(comment({ body: '# a heading\n\n- list' }))).toBe(
      `${commentLine(comment())}\n\n# a heading\n\n- list`,
    );
    expect(commentBody(comment({ body: '  ' }))).toContain('_(no text)_');
  });
});

describe('the project', () => {
  it('is the mapped Linear project, else the mapped team (key, then name), else Triage', () => {
    const key = (project: string | null, team: { key: string; name: string }) =>
      projectKeyOf({ project, team }, mapping);
    expect(key('platform', { key: 'ENG', name: 'Engineering' })).toBe('Platform');
    expect(key('Other', { key: 'MOB', name: 'Mobile' })).toBe('MOB');
    expect(key(null, { key: 'OPS', name: 'Engineering' })).toBe('engineering');
    expect(key('Other', { key: 'OPS', name: 'Operations' })).toBeNull();
  });
});

describe('the plan', () => {
  it('places a sub-issue of an issue in the trash as it places one of an issue that is there', () => {
    const trashed = [
      { identifier: 'ENG-1', parentIdentifier: null, project: 'Platform', team: { key: 'ENG', name: 'Engineering' } },
    ];
    const map = { triageTeam: 'Core', projects: { Platform: 'API', ENG: 'WEB' } };
    const child = issue('ENG-2', { parentIdentifier: 'ENG-1' });
    const [planned] = buildPlan([child], map, [], trashed).issues;
    // The parent is not made, so the child is top-level, in the project its parent would be in.
    expect(planned).toMatchObject({ parentIdentifier: null, projectKey: 'Platform' });
  });

  // ENG-4 > ENG-5 > ENG-6: the project of ENG-4 is one that fewer people see than the team's.
  const map = { triageTeam: 'Core', projects: { Secret: 'WEB', ENG: 'API', Open: 'API' } };
  const chain = (patch: Partial<LinearIssue> = {}) => [
    issue('ENG-5', { parentIdentifier: 'ENG-4', ...patch }),
    issue('ENG-6', { parentIdentifier: 'ENG-5' }),
  ];
  const placesOf = (plan: ReturnType<typeof buildPlan>) =>
    plan.issues.map((entry) => [entry.identifier, entry.projectKey, entry.placeBy]);

  it('does not guess a project for the sub-issues under one that could not be read', () => {
    const unreadable = [{ ref: 'ENG-4', message: 'no', parentRef: null }];
    expect(placesOf(buildPlan(chain(), map, unreadable))).toEqual([
      ['ENG-5', null, ['ENG-4']],
      ['ENG-6', null, ['ENG-5', 'ENG-4']],
    ]);
    // A Linear project of its own says where it goes.
    expect(placesOf(buildPlan(chain({ project: 'Open' }), map, unreadable))).toEqual([
      ['ENG-5', 'Open', undefined],
      ['ENG-6', null, undefined],
    ]);
  });

  it('does not guess one under a trashed issue that was read in part', () => {
    const trashed = {
      identifier: 'ENG-4',
      parentIdentifier: null,
      project: null,
      team: { key: 'ENG', name: 'Engineering' },
    };
    expect(placesOf(buildPlan(chain(), map, [], [{ ...trashed, partlyRead: true }]))).toEqual([
      ['ENG-5', null, ['ENG-4']],
      ['ENG-6', null, ['ENG-5', 'ENG-4']],
    ]);
    expect(placesOf(buildPlan(chain(), map, [], [{ ...trashed, project: 'Secret', partlyRead: true }]))).toEqual([
      ['ENG-5', 'Secret', undefined],
      ['ENG-6', null, undefined],
    ]);
    // Read in full, it has no project: its team decides.
    expect(placesOf(buildPlan(chain(), map, [], [trashed]))).toEqual([
      ['ENG-5', 'ENG', undefined],
      ['ENG-6', null, undefined],
    ]);
  });

  it('lists a parent before its sub-issues, keeps one level, and names a parent it could not keep', () => {
    const plan = buildPlan(
      [
        issue('ENG-3', { parentIdentifier: 'ENG-1' }),
        issue('ENG-1'),
        issue('ENG-2', { parentIdentifier: 'ENG-3' }),
        issue('ENG-4', { parentIdentifier: 'OPS-9' }),
        issue('ENG-5', { title: '   ' }),
      ],
      mapping,
    );
    // ENG-2 under ENG-3 under ENG-1: ENG-3 has a sub-issue, so it is top-level and only names ENG-1.
    expect(plan.issues.map((entry) => [entry.identifier, entry.parentIdentifier])).toEqual([
      ['ENG-3', null],
      ['ENG-2', 'ENG-3'],
      ['ENG-1', null],
      ['ENG-4', null],
      ['ENG-5', null],
    ]);
    expect(plan.droppedLinks).toEqual(['ENG-3']);
    const byId = new Map(plan.issues.map((entry) => [entry.identifier, entry]));
    expect(byId.get('ENG-3')?.description).toContain('- Linear parents: ENG-1');
    expect(byId.get('ENG-2')?.description).toContain('- Linear parents: ENG-3 › ENG-1');
    expect(byId.get('ENG-4')?.description).toContain('- Linear parents: OPS-9');
    expect(byId.get('ENG-5')?.title).toBe('Linear issue ENG-5');
  });

  it('gives a sub-issue the project of its own mapping too', () => {
    const plan = buildPlan(
      [issue('ENG-1', { project: 'Platform' }), issue('ENG-2', { parentIdentifier: 'ENG-1', project: 'Platform' })],
      mapping,
    );
    expect(plan.issues.map((entry) => entry.projectKey)).toEqual(['Platform', 'Platform']);
  });

  it.each([
    ['it has no Linear project', null],
    ['no mapping names its Linear project', 'Unmapped'],
  ])('keeps a sub-issue with its parent, not where its team is mapped, when %s', (_, project) => {
    // `engineering` maps the team both are in.
    const plan = buildPlan(
      [issue('ENG-1', { project: 'Platform' }), issue('ENG-2', { parentIdentifier: 'ENG-1', project })],
      mapping,
    );
    expect(plan.issues.map((entry) => [entry.identifier, entry.projectKey])).toEqual([
      ['ENG-1', 'Platform'],
      ['ENG-2', null],
    ]);
  });

  it('gives a sub-issue of another team than its parent’s its team’s mapping', () => {
    const plan = buildPlan(
      [
        issue('ENG-1', { project: 'Platform' }),
        issue('MOB-2', { parentIdentifier: 'ENG-1', team: { key: 'MOB', name: 'Mobile', private: false } }),
      ],
      mapping,
    );
    expect(plan.issues.map((entry) => entry.projectKey)).toEqual(['Platform', 'MOB']);
  });

  // ENG-4 > OPS-5 > OPS-6, and no mapping names the team OPS or a Linear project of its issues.
  const ops = { key: 'OPS', name: 'Operations', private: false };
  const acrossTeams = [
    issue('OPS-5', { team: ops, parentIdentifier: 'ENG-4' }),
    issue('OPS-6', { team: ops, parentIdentifier: 'OPS-5' }),
  ];

  it('puts a sub-issue of a team no mapping names with its parent, also one that has sub-issues', () => {
    const plan = buildPlan([issue('ENG-4', { project: 'Platform' }), ...acrossTeams], mapping);
    expect(plan.issues.map((entry) => [entry.identifier, entry.parentIdentifier, entry.projectKey])).toEqual([
      ['ENG-4', null, 'Platform'],
      ['OPS-5', null, 'Platform'],
      ['OPS-6', 'OPS-5', null],
    ]);
  });

  it('does not guess one for it while the parent cannot be read', () => {
    const plan = buildPlan(acrossTeams, mapping, [{ ref: 'ENG-4', message: 'no', parentRef: null }]);
    expect(plan.issues.map((entry) => [entry.identifier, entry.projectKey, entry.placeBy])).toEqual([
      ['OPS-5', null, ['ENG-4']],
      ['OPS-6', null, ['OPS-5', 'ENG-4']],
    ]);
  });

  it('puts a sub-issue made top-level where the issue above it goes, when it has no Linear project', () => {
    const plan = buildPlan(
      [
        issue('ENG-1', { project: 'Platform' }),
        issue('ENG-2', { parentIdentifier: 'ENG-1' }),
        issue('ENG-3', { parentIdentifier: 'ENG-2' }),
      ],
      mapping,
    );
    // ENG-2 has a sub-issue, so it is top-level; ENG-3 follows it in Thrustq.
    expect(plan.issues.map((entry) => [entry.identifier, entry.parentIdentifier, entry.projectKey])).toEqual([
      ['ENG-1', null, 'Platform'],
      ['ENG-2', null, 'Platform'],
      ['ENG-3', 'ENG-2', null],
    ]);
  });

  it('says what a top-level issue goes with, so it can follow where that one is now', () => {
    const plan = buildPlan([issue('ENG-4', { project: 'Platform' }), ...acrossTeams], mapping);
    expect(plan.issues.map((entry) => [entry.identifier, entry.follows])).toEqual([
      ['ENG-4', undefined],
      ['OPS-5', ['ENG-4']],
      ['OPS-6', undefined],
    ]);
  });

  it('asks for a parent that is not listed only when it decides where an issue goes', () => {
    expect(parentsToRead(acrossTeams, mapping)).toEqual(['ENG-4']);
    const own = issue('OPS-5', { team: ops, parentIdentifier: 'ENG-4', project: 'Platform' });
    expect(parentsToRead([own], mapping)).toEqual([]);
    // With the parent's place known, the next one up is asked for when it decides.
    const parent = { identifier: 'ENG-4', parentIdentifier: 'ENG-1', project: null, team: { key: 'ENG', name: 'E' } };
    const none = { triageTeam: 'Core', projects: {} };
    expect(parentsToRead(acrossTeams, none, [parent])).toEqual(['ENG-1']);
    expect(parentsToRead(acrossTeams, mapping, [{ ...parent, project: 'Platform' }])).toEqual([]);
  });
});

describe('an issue that cannot be read', () => {
  it('is not counted as a dropped link, which is in no header', () => {
    const issues = [issue('ENG-1'), issue('ENG-3', { parentIdentifier: 'ENG-2' })];
    const unreadable = [{ ref: 'ENG-2', message: 'no', parentRef: 'ENG-1' }];
    expect(buildPlan(issues, mapping, unreadable).droppedLinks).toEqual([]);
  });
});
