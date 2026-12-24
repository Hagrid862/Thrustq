import { describe, expect, it } from 'vitest';
import { BEN, rows } from '../local-db/testing';
import { BUG, issueRows } from '../store/issue-fixture';
import {
  type CsvFile,
  guessMapping,
  IMPORT_MAX_NEW_LABELS,
  IMPORT_MAX_ROWS,
  type ImportContext,
  importRequests,
  planImport,
  readCsv,
  readDate,
  statusValues,
} from './import-issues';

const context: ImportContext = {
  people: [rows.user(BEN, 'Ben Okafor', 'ben@acme.test')],
  labels: issueRows.label,
  scale: 'tshirt',
  statuses: [],
  existing: [],
};

function file(text: string): CsvFile {
  const read = readCsv(text);
  if ('error' in read) throw new Error(read.error);
  return read;
}

const plan = (text: string, choices = {}) => {
  const read = file(text);
  return planImport(read, guessMapping(read.headers), choices, context);
};

describe('readCsv', () => {
  it('says why a file cannot be imported', () => {
    expect(readCsv('Title\n')).toEqual({ error: 'The file has no rows under its header line.' });
    const many = `Title\n${'x\n'.repeat(IMPORT_MAX_ROWS + 1)}`;
    expect(readCsv(many)).toEqual({ error: expect.stringContaining(`at most ${IMPORT_MAX_ROWS}`) });
    expect('error' in readCsv(`Title\n${'x\n'.repeat(IMPORT_MAX_ROWS)}`)).toBe(false);
    expect(readCsv(`${'a,'.repeat(101)}a\n1`)).toEqual({ error: expect.stringContaining('columns') });
  });
});

describe('planImport', () => {
  it('reads an Asana export: sections, completed tasks, assignee emails, tags and subtasks', () => {
    const made = plan(
      [
        'Task ID,Completed At,Name,Section/Column,Assignee,Assignee Email,Due Date,Tags,Notes,Parent task',
        '2,,Child,Doing,,,,,,Parent',
        '1,,Parent,Doing,Ben,BEN@acme.test,2026-05-04,"bug, Ops",Some notes,',
        '3,2026-05-01,Old one,To do,Nobody,nobody@acme.test,,,,',
      ].join('\n'),
    );
    expect(made.issues.map((issue) => [issue.title, issue.status, issue.parent])).toEqual([
      ['Parent', 'in_progress', null],
      ['Child', 'in_progress', 0],
      ['Old one', 'done', null],
    ]);
    expect(made.issues[0]).toMatchObject({
      assigneeId: BEN,
      dueDate: '2026-05-04',
      labels: ['bug', 'ops'],
      description: 'Some notes',
    });
    expect(made.newLabels).toEqual([{ name: 'Ops', color: 'blue' }]);
    expect(made.left.assignees).toBe(1);
  });

  it('reads a Trello export: lists, label colours, several members and archived cards', () => {
    const made = plan(
      [
        'Card ID,Card Name,Card Description,Labels,Members,Due Date,List Name,Archived',
        'a,Ship it,,"Infra (yellow), (green)","x, Ben Okafor",4 May 2026,Sprint 3,false',
        'b,Gone,,,,,Done,true',
        'c,,,,,,Done,false',
      ].join('\n'),
      { 'Sprint 3': 'todo' },
    );
    expect(made.issues).toEqual([
      expect.objectContaining({ title: 'Ship it', status: 'todo', assigneeId: BEN, dueDate: '2026-05-04' }),
    ]);
    expect(made.newLabels).toEqual([{ name: 'Infra', color: 'orange' }]);
    expect(made.left).toMatchObject({ archived: 1, untitled: 1 });
  });

  it('reads what Thrustq exports, quotes of the formula guard taken off', () => {
    const made = plan(
      "ID,Title,Status,Priority,Estimate,Parent\nWEB-1,'=1+1,In Review,Urgent,M,\nWEB-2,B,Done,x,4,WEB-1",
    );
    expect(made.issues).toMatchObject([
      { title: '=1+1', status: 'in_review', priority: 'urgent', estimate: 3, parent: null },
      { title: 'B', status: 'done', priority: 'none', estimate: null, parent: 0 },
    ]);
    expect(made.left.estimates).toBe(1);
  });

  it('keeps the leading quotes of a file that is not Thrustq’s', () => {
    const made = plan("Task ID,Name,Notes\n1,'@here' does nothing,'+1");
    expect(made.issues).toMatchObject([{ title: "'@here' does nothing", description: "'+1" }]);
  });

  it('is Done by a completed column only when it holds a yes or a date', () => {
    const values = ['yes', 'TRUE', '1', '2026-05-04', '5/4/2026', 'May 4, 2026', 'no', 'N', '0%', 'Not yet', ''];
    const made = plan(`Title,Completed\n${values.map((value) => `a,"${value}"`).join('\n')}`);
    expect(made.issues.map((issue) => issue.status === 'done')).toEqual(values.map((_, at) => at < 6));
  });

  it('takes a label that is there under the whole text before it reads a Trello colour', () => {
    const labels = [{ ...(context.labels[0] as (typeof context.labels)[number]), name: 'Priority (Blue)' }];
    const read = file('Title,Labels\na,priority   (blue)');
    const made = planImport(read, guessMapping(read.headers), {}, { ...context, labels });
    expect(made.newLabels).toEqual([]);
    expect(made.issues[0]?.labels).toEqual(['priority (blue)']);
  });

  it('keeps one level of sub-issues', () => {
    const made = plan('ID,Title,Parent\n1,A,\n2,B,1\n3,C,2\n4,D,4');
    expect(made.issues.map((issue) => issue.parent)).toEqual([null, 0, null, null]);
    expect(made.left.parents).toBe(2);
  });

  it('cuts what is too long and caps the new labels', () => {
    const labels = Array.from({ length: IMPORT_MAX_NEW_LABELS + 5 }, (_, at) => `Title ${at},L${at}`);
    const made = plan(`Title,Labels\n${labels.join('\n')}\n${'x'.repeat(300)},`);
    expect(made.newLabels).toHaveLength(IMPORT_MAX_NEW_LABELS);
    expect(made.left.labels).toBe(5);
    expect(made.issues.at(-1)?.title).toHaveLength(255);
    expect(made.left.shortened).toBe(1);
  });

  it('offers a choice for each value of the status column, unless there are too many', () => {
    const few = file('Title,Status\na,One\nb,Two\nc,One');
    expect(statusValues(few, guessMapping(few.headers))).toEqual(['One', 'Two']);
    const many = file(`Title,Status\n${Array.from({ length: 31 }, (_, at) => `a,${at}`).join('\n')}`);
    expect(statusValues(many, guessMapping(many.headers))).toEqual([]);
  });
});

describe('cell text that names something every object has', () => {
  it('is no status and no label colour', () => {
    const made = plan('Title,Status,Labels\na,constructor,x (constructor)\nb,__proto__,');
    expect(made.issues.map((issue) => issue.status)).toEqual(['backlog', 'backlog']);
    expect(made.newLabels).toEqual([{ name: 'x (constructor)', color: 'blue' }]);
  });
});

describe('readDate', () => {
  it.each([
    ['2026-05-04', '2026-05-04'],
    ['2026/5/4 10:00', '2026-05-04'],
    ['May 4, 2026', '2026-05-04'],
    ['04/May/26 5:00 PM', '2026-05-04'],
    ['25/12/2026', '2026-12-25'],
    ['12/25/2026', '2026-12-25'],
    ['3/4/2026', null],
    ['2026-02-30', null],
    ['soon', null],
  ])('reads %j as %j', (value, expected) => {
    expect(readDate(value)).toBe(expected);
  });
});

describe('importRequests', () => {
  it('makes the new labels, then the issues with their ids', () => {
    let next = 0;
    const made = plan('ID,Title,Labels,Parent\n1,A,"Bug, New",\n2,B,,1');
    const requests = importRequests(made, 'project', context.labels, () => `id${++next}`);
    expect(requests).toEqual([
      { name: 'label.create', args: { id: 'id1', name: 'New', color: 'blue' } },
      // The status is named even when it is Backlog, so none of them waits in a triage queue (#708).
      {
        name: 'issue.create',
        args: { id: 'id2', project_id: 'project', title: 'A', status: 'backlog', label_ids: [BUG, 'id1'] },
      },
      {
        name: 'issue.create',
        args: { id: 'id3', project_id: 'project', title: 'B', status: 'backlog', parent_id: 'id2' },
      },
    ]);
  });
});

describe('planImport of an export', () => {
  const columns = 'ID,Title,Description,Status,Team status,Created,Blocks,Blocked by,Related to,Duplicate of,Comments';
  const comments = [
    '--- Comment by Ana on 2026-03-01T09:00:00.000Z ---',
    'Why?',
    '',
    '--- Reply by Ben on 2026-03-02T09:00:00.000Z ---',
    'Because.',
  ].join('\n');
  const text = [
    columns,
    `WEB-1,First,Text,In Progress,Building,2026-01-02T03:04:05.000Z,"WEB-2, OPS-9",,WEB-2,,"${comments}"`,
    'WEB-2,Second,,Todo,Elsewhere,May 4 2026,,WEB-1,WEB-1,,',
  ].join('\n');
  const statuses = [{ id: 'building', name: 'Building', category: 'in_review' as const }];
  const read = file(text);
  const planned = (more: Partial<ImportContext> = {}, includeDuplicates = false) =>
    planImport(read, guessMapping(read.headers), {}, { ...context, statuses, ...more }, { includeDuplicates });
  const there = {
    id: 'there',
    title: 'First',
    description: 'Text\n',
    created_at: '2026-01-02T03:04:05+00:00',
    parent_id: null,
  };

  it('keeps the day, the team’s status, the comments with their threads and each relation once', () => {
    const made = planned();
    expect(made.issues.map((issue) => [issue.status, issue.statusId, issue.createdAt])).toEqual([
      ['in_review', 'building', '2026-01-02T03:04:05.000Z'],
      ['todo', null, '2026-05-04T12:00:00.000Z'],
    ]);
    expect(made.left).toMatchObject({ teamStatuses: 1, relations: 1 });
    expect(made.issues[0]?.comments).toEqual([
      { body: '**Ana** commented on 2026-03-01:\n\nWhy?', parent: null },
      { body: '**Ben** commented on 2026-03-02:\n\nBecause.', parent: 0 },
    ]);
    expect(made.relations).toEqual([
      { from: 0, to: 1, type: 'blocks' },
      { from: 0, to: 1, type: 'related' },
    ]);

    let next = 0;
    const requests = importRequests(made, 'project', [], () => `new-${++next}`);
    expect(requests.map((request) => request.name)).toEqual([
      'issue.create',
      'issue.create',
      'comment.create',
      'comment.create',
      'issue_relation.add',
      'issue_relation.add',
    ]);
    expect(requests[0]?.args).toMatchObject({ status_id: 'building', created_at: '2026-01-02T03:04:05.000Z' });
    expect(requests[3]?.args).toMatchObject({ issue_id: 'new-1', parent_id: 'new-3' });
    expect(requests[4]?.args).toEqual({ issue_id: 'new-1', related_issue_id: 'new-2', type: 'blocks' });
  });

  it('skips what the project has already, and relates the new issues to it', () => {
    const made = planned({ existing: [there] });
    expect(made.duplicates).toBe(1);
    expect(made.issues.map((issue) => issue.title)).toEqual(['Second']);
    expect(made.relations).toEqual([
      { from: 'there', to: 0, type: 'blocks' },
      { from: 'there', to: 0, type: 'related' },
    ]);
    expect(planned({ existing: [there] }, true).issues).toHaveLength(2);
  });

  it('tells two issues without a description apart by their day', () => {
    const made = planned({ existing: [{ ...there, title: 'Second', description: '' }] });
    expect(made.duplicates).toBe(0);
  });

  it('does not put the writer’s line on a comment twice', () => {
    const again = file(
      'Title,Comments\nOne,"--- Comment by Cleo on 2026-04-01T00:00:00.000Z ---\n**Ana** commented on 2026-03-01:\n\nWhy?"',
    );
    const made = planImport(again, guessMapping(again.headers), {}, context);
    expect(made.issues[0]?.comments[0]?.body).toBe('**Ana** commented on 2026-03-01:\n\nWhy?');
  });
});
