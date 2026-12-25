import { describe, expect, it } from 'vitest';
import type { JiraComment, JiraIssue } from './jira.ts';
import {
  buildPlan,
  commentBody,
  commentLine,
  convert,
  describe as describeIssue,
  epicFact,
  headerLine,
  importPriority,
  importStatus,
  isCanceledResolution,
  parentKeyOf,
  parseHeader,
  projectKeyOf,
  relationsOf,
} from './plan.ts';

const issue = (key: string, patch: Partial<JiraIssue> = {}): JiraIssue => ({
  key,
  url: `https://acme.atlassian.net/browse/${key}`,
  summary: `Title of ${key}`,
  description: {
    version: 1,
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: `Body of ${key}` }] }],
  },
  createdAt: '2026-11-02T09:15:21.482+0100',
  resolvedAt: null,
  dueDate: null,
  issueType: { name: 'Task', subtask: false },
  project: { key: 'PLAT', name: 'Platform' },
  status: { name: 'To Do', category: 'new' },
  resolution: null,
  priority: null,
  labels: [],
  assignee: null,
  reporter: null,
  parent: null,
  epicLink: null,
  sprints: [],
  storyPoints: null,
  links: [],
  attachments: 0,
  comments: [],
  ...patch,
});
const subtask = (key: string, parent: string, patch: Partial<JiraIssue> = {}) =>
  issue(key, { issueType: { name: 'Sub-task', subtask: true }, parent: { key: parent, type: 'Task' }, ...patch });

const mapping = { triageTeam: 'Core', projects: { PLAT: 'API', 'Mobile app': 'WEB' } };

describe('status', () => {
  const status = (category: string, resolution: string | null = null) =>
    importStatus({ name: 'Any name', category }, resolution);

  it('maps a status by its category, whatever its name says', () => {
    expect(status('new').status).toBe('todo');
    expect(status('indeterminate').status).toBe('in_progress');
    expect(importStatus({ name: 'In Review', category: 'indeterminate' }, null).status).toBe('in_progress');
    expect(importStatus({ name: 'Backlog', category: 'new' }, null).status).toBe('todo');
    expect(status('done').status).toBe('done');
    expect(status('done', 'Done').status).toBe('done');
    expect(status('done', 'Fixed').status).toBe('done');
    expect(status('new').guessed).toBe(false);
  });

  it('makes a Done issue with the resolution "Won\'t Do" or "Duplicate" Canceled, with either apostrophe', () => {
    expect(status('done', "Won't Do").status).toBe('canceled');
    expect(status('done', 'Won’t Do').status).toBe('canceled');
    expect(status('done', "WON'T DO").status).toBe('canceled');
    expect(status('done', 'Duplicate').status).toBe('canceled');
    // Other resolutions are not read as canceled: the issue did not say so.
    expect(status('done', "Won't Fix").status).toBe('done');
    expect(status('done', 'Cannot Reproduce').status).toBe('done');
    // A resolution on an open issue (a workflow that leaves it) changes nothing.
    expect(status('indeterminate', 'Duplicate').status).toBe('in_progress');
    expect(isCanceledResolution(null)).toBe(false);
  });

  it('puts a status with no category, or one it does not know, in Backlog and says it guessed', () => {
    expect(status('undefined')).toEqual({ status: 'backlog', guessed: true });
    expect(status('')).toEqual({ status: 'backlog', guessed: true });
    expect(status('something-new')).toEqual({ status: 'backlog', guessed: true });
  });
});

describe('priority', () => {
  it('maps Highest to Urgent, High, Medium, and Low and Lowest to Low, ignoring case', () => {
    expect(importPriority('Highest')).toBe('urgent');
    expect(importPriority('High')).toBe('high');
    expect(importPriority('Medium')).toBe('medium');
    expect(importPriority('Low')).toBe('low');
    expect(importPriority('Lowest')).toBe('low');
    expect(importPriority('HIGHEST')).toBe('urgent');
  });

  it('sends no priority for none, or for a name of the site that the issue does not map', () => {
    expect(importPriority(null)).toBeUndefined();
    expect(importPriority('Blocker')).toBeUndefined();
    expect(importPriority('Critical')).toBeUndefined();
    expect(importPriority('')).toBeUndefined();
  });
});

describe('the header and the comment line', () => {
  it('makes the header and finds it again, only for a Jira browse address of this site', () => {
    const one = issue('PLAT-12');
    expect(headerLine(one)).toBe('Imported from Jira PLAT-12 · https://acme.atlassian.net/browse/PLAT-12');
    const site = 'https://acme.atlassian.net';
    expect(parseHeader(`${headerLine(one)}\n\n- Opened 2026-11-02`, site)).toBe('PLAT-12');
    // Another site, another source, and a key that is not a Jira key are not these issues.
    expect(parseHeader(headerLine(one), 'https://other.atlassian.net')).toBeNull();
    expect(parseHeader('Imported from Linear PLAT-12 · https://acme.atlassian.net/browse/PLAT-12', site)).toBeNull();
    expect(parseHeader('Imported from Jira 12 · https://acme.atlassian.net/browse/12', site)).toBeNull();
    expect(parseHeader('Imported from Jira PLAT-12 · https://acme.atlassian.net/browse/PLAT-13', site)).toBeNull();
    expect(parseHeader('Just text', site)).toBeNull();
  });

  it('names the author and the day in the first line of a comment, then the converted text', () => {
    const comment: JiraComment = {
      id: '10100',
      body: {
        version: 1,
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello *there*' }] }],
      },
      createdAt: '2026-11-03T08:10:00.000+0100',
      url: 'https://acme.atlassian.net/browse/PLAT-1?focusedCommentId=10100',
      author: 'Ada Lovelace',
      restricted: false,
    };
    expect(commentLine(comment)).toBe(
      '**Ada Lovelace** commented on 2026-11-03 · [Jira](https://acme.atlassian.net/browse/PLAT-1?focusedCommentId=10100)',
    );
    // The text goes through the core's ADF converter, which escapes what would be Markdown.
    expect(commentBody(comment, convert(comment.body))).toBe(`${commentLine(comment)}\n\nHello \\*there\\*`);
    expect(commentBody({ ...comment, body: null }, convert(null))).toBe(`${commentLine(comment)}\n\n_(no text)_`);
  });
});

describe('the description', () => {
  it('starts with the header, then the facts Thrustq has no field for, then the description', () => {
    const text = describeIssue(
      issue('PLAT-2', {
        reporter: 'Ada Lovelace',
        resolvedAt: '2026-11-20T16:40:02.117+0100',
        status: { name: 'Done', category: 'done' },
        resolution: 'Cannot Reproduce',
        issueType: { name: 'Bug', subtask: false },
        priority: 'Blocker',
        parent: { key: 'PLAT-1', type: 'Epic' },
        assignee: 'Grace Hopper',
        storyPoints: 5,
        sprints: [
          { name: 'Sprint 3', state: 'closed' },
          { name: 'Sprint 4', state: 'active' },
        ],
        dueDate: '2026-12-20',
        links: [
          { phrase: 'blocks', key: 'PLAT-4' },
          { phrase: 'blocks', key: 'PLAT-5' },
          { phrase: 'blocks', key: 'PLAT-4' },
          { phrase: 'is blocked by', key: 'PLAT-9' },
        ],
      }),
      ['PLAT-1'],
      'The body.',
    );
    expect(text).toBe(
      [
        'Imported from Jira PLAT-2 · https://acme.atlassian.net/browse/PLAT-2',
        '',
        '- Opened 2026-11-02 by Ada Lovelace',
        '- Resolved 2026-11-20',
        '- Jira status: Done',
        '- Jira resolution: Cannot Reproduce',
        '- Jira type: Bug',
        '- Jira project: Platform (PLAT)',
        '- Jira priority: Blocker',
        '- Jira parents: PLAT-1',
        '- Epic: PLAT-1',
        '- Assignee: Grace Hopper',
        '- Story points: 5',
        '- Sprints: Sprint 3 (closed), Sprint 4 (active)',
        '- Due 2026-12-20',
        '- Blocks: PLAT-4, PLAT-5',
        '- Is blocked by: PLAT-9',
        '',
        '---',
        '',
        'The body.',
      ].join('\n'),
    );
  });

  it('has only the lines the issue has, and no separator for an empty description', () => {
    const text = describeIssue(
      issue('PLAT-3', { priority: 'High', resolution: 'Done', sprints: [{ name: 'Sprint 1', state: '' }] }),
      [],
      '  ',
    );
    expect(text).toBe(
      [
        'Imported from Jira PLAT-3 · https://acme.atlassian.net/browse/PLAT-3',
        '',
        '- Opened 2026-11-02',
        '- Jira status: To Do',
        '- Jira type: Task',
        '- Jira project: Platform (PLAT)',
        '- Sprint: Sprint 1',
      ].join('\n'),
    );
  });

  it('keeps the header whole when the description is long', () => {
    const text = describeIssue(issue('PLAT-4'), [], 'x'.repeat(200_000));
    expect([...text]).toHaveLength(100_000);
    expect(text.startsWith('Imported from Jira PLAT-4 · ')).toBe(true);
  });
});

describe('relations', () => {
  it('are the blocks, duplicate and relates links, by their phrase; other links are not', () => {
    const links = ['blocks', 'is blocked by', 'duplicates', 'Is duplicated by', 'relates to', 'clones', 'constructor'];
    expect(
      relationsOf(issue('PLAT-1', { links: links.map((phrase, at) => ({ phrase, key: `PLAT-${at + 2}` })) })),
    ).toEqual([
      { type: 'blocks', ref: 'PLAT-2' },
      { type: 'blocked_by', ref: 'PLAT-3' },
      { type: 'duplicate_of', ref: 'PLAT-4' },
      { type: 'duplicated_by', ref: 'PLAT-5' },
      { type: 'related', ref: 'PLAT-6' },
    ]);
  });
});

describe('parents and epics', () => {
  it('a sub-task has a parent; the epic of a story is only named in the header', () => {
    const story = issue('PLAT-2', { parent: { key: 'PLAT-1', type: 'Epic' } });
    expect(parentKeyOf(story)).toBeNull();
    expect(epicFact(story)).toBe('Epic: PLAT-1');
    expect(parentKeyOf(subtask('PLAT-3', 'PLAT-2'))).toBe('PLAT-2');
    expect(epicFact(subtask('PLAT-3', 'PLAT-2'))).toBeNull();
    // The older "Epic Link" field says the same thing; a parent of another type is named by its type.
    expect(epicFact(issue('PLAT-5', { epicLink: 'PLAT-1' }))).toBe('Epic: PLAT-1');
    expect(epicFact(issue('PLAT-6', { parent: { key: 'ROAD-3', type: 'Initiative' } }))).toBe('Initiative: ROAD-3');
    expect(epicFact(issue('PLAT-7', { parent: { key: 'ROAD-3', type: '' } }))).toBe('Parent: ROAD-3');
    expect(epicFact(issue('PLAT-8'))).toBeNull();
  });

  it('lists a parent before its sub-tasks, whatever order the issues came in', () => {
    const plan = buildPlan(
      [subtask('PLAT-3', 'PLAT-2'), issue('PLAT-1'), issue('PLAT-2'), subtask('PLAT-4', 'PLAT-2')],
      mapping,
    );
    expect(plan.issues.map((entry) => [entry.key, entry.parentKey])).toEqual([
      ['PLAT-1', null],
      ['PLAT-2', null],
      ['PLAT-3', 'PLAT-2'],
      ['PLAT-4', 'PLAT-2'],
    ]);
    expect(plan.droppedLinks).toEqual([]);
  });

  it('names the parent in the header and keeps the sub-task top-level when the query did not return the parent', () => {
    const plan = buildPlan([subtask('PLAT-3', 'PLAT-2')], mapping);
    expect(plan.issues[0]?.parentKey).toBeNull();
    expect(plan.issues[0]?.description).toContain('- Jira parents: PLAT-2');
    expect(plan.issues[0]?.projectKey).toBe('PLAT');
  });

  it('drops the link of a sub-task that has sub-tasks of its own (a site hierarchy), and names the chain', () => {
    const plan = buildPlan([issue('PLAT-1'), subtask('PLAT-2', 'PLAT-1'), subtask('PLAT-3', 'PLAT-2')], mapping);
    expect(plan.droppedLinks).toEqual(['PLAT-2']);
    expect(plan.issues.map((entry) => [entry.key, entry.parentKey])).toEqual([
      ['PLAT-1', null],
      ['PLAT-2', null],
      ['PLAT-3', 'PLAT-2'],
    ]);
    expect(plan.issues.find((entry) => entry.key === 'PLAT-3')?.description).toContain(
      '- Jira parents: PLAT-2 › PLAT-1',
    );
  });

  it('puts a sub-issue in its parent project, and a top-level issue where the mapping says', () => {
    const plan = buildPlan(
      [
        issue('PLAT-1'),
        subtask('PLAT-2', 'PLAT-1'),
        issue('MOB-1', { project: { key: 'MOB', name: 'Mobile app' } }),
        issue('OPS-1', { project: { key: 'OPS', name: 'Operations' } }),
      ],
      mapping,
    );
    expect(plan.issues.map((entry) => [entry.key, entry.projectKey])).toEqual([
      ['PLAT-1', 'PLAT'],
      ['PLAT-2', null],
      ['MOB-1', 'Mobile app'],
      ['OPS-1', null],
    ]);
  });
});

describe('the project of an issue', () => {
  it('goes by the key of its Jira project, then by its name, any case, else to Triage', () => {
    const project = (key: string, name: string) => ({ project: { key, name } });
    expect(projectKeyOf(project('PLAT', 'Whatever'), mapping)).toBe('PLAT');
    expect(projectKeyOf(project('plat', 'Whatever'), mapping)).toBe('PLAT');
    expect(projectKeyOf(project('MOB', 'MOBILE APP'), mapping)).toBe('Mobile app');
    expect(projectKeyOf(project('OPS', 'Operations'), mapping)).toBeNull();
    // The key wins over the name.
    expect(projectKeyOf(project('PLAT', 'Mobile app'), mapping)).toBe('PLAT');
  });
});

describe('the plan', () => {
  it('cuts the title, replaces an empty one, and turns the Jira text into Markdown', () => {
    const plan = buildPlan(
      [
        issue('PLAT-1', { summary: ` ${'x'.repeat(300)} ` }),
        issue('PLAT-2', { summary: '   ' }),
        issue('PLAT-3', {
          description: {
            version: 1,
            type: 'doc',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'Note' }] },
              {
                type: 'panel',
                attrs: { panelType: 'info' },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Panel' }] }],
              },
            ],
          },
        }),
      ],
      mapping,
    );
    expect([...(plan.issues[0]?.title ?? '')]).toHaveLength(255);
    expect(plan.issues[1]?.title).toBe('Jira issue PLAT-2');
    expect(plan.issues[2]?.description).toContain('---\n\nNote\n\n> Panel');
    expect(plan.issues[2]?.losses).toEqual(['panel shown as a quote']);
  });

  it('keeps each label once and leaves out a priority it does not map', () => {
    const plan = buildPlan([issue('PLAT-1', { labels: ['ci', 'ci', 'CI'], priority: 'Blocker' })], mapping);
    expect(plan.issues[0]?.labels).toEqual(['ci', 'CI']);
    expect(plan.issues[0]?.priority).toBeUndefined();
  });
});

describe('an issue that cannot be read', () => {
  it('is not counted as a dropped link, which is in no header', () => {
    const subtask = (key: string, parent: string) =>
      issue(key, { issueType: { name: 'Sub-task', subtask: true }, parent: { key: parent, type: 'Task' } });
    const unreadable = [{ ref: 'PLAT-2', message: 'no', parentRef: 'PLAT-1' }];
    expect(buildPlan([issue('PLAT-1'), subtask('PLAT-3', 'PLAT-2')], mapping, unreadable).droppedLinks).toEqual([]);
  });
});
