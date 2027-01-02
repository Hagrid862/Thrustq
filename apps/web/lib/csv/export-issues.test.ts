import { DEFAULT_DISPLAY_OPTIONS } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { BEN, WEB } from '../local-db/testing';
import { ISSUE, issueRows, issueStore } from '../store/issue-fixture';
import { LOGIN, listStore, OPS_TASK } from '../store/list-fixture';
import { Query } from '../store/query';
import { readComments } from './comments';
import { parseCsv, unguardCell } from './csv';
import { csvFilename, EXPORT_COLUMNS, issuesCsv, viewIssueIds } from './export-issues';

describe('issuesCsv', () => {
  it('writes a line for each issue, with names where the row has ids', () => {
    const [header, line, ...rest] = parseCsv(issuesCsv(new Query(issueStore()), [ISSUE], BEN)) ?? [];
    expect(header).toEqual(EXPORT_COLUMNS);
    expect(rest).toEqual([]);
    const cells = Object.fromEntries(EXPORT_COLUMNS.map((column, at) => [column, line?.[at]]));
    expect(cells).toMatchObject({
      ID: 'WEB-42',
      Title: 'Fix the login',
      Status: 'Todo',
      Priority: 'Medium',
      Assignee: 'Ben',
      Labels: 'Bug',
    });
  });

  it('writes when the SLA of an issue is due, and nothing where there is none', () => {
    const store = issueStore();
    const due = () => {
      const [header, line] = parseCsv(issuesCsv(new Query(store), [ISSUE], BEN)) ?? [];
      return line?.[header?.indexOf('SLA due') ?? -1];
    };
    expect(due()).toBe('');
    const row = store.row('issue', ISSUE);
    if (!row) throw new Error('No issue');
    store.batch((tx) =>
      tx.replaceConfirmed({ ...issueRows, issue: [{ ...row, sla_breaches_at: '2026-12-20T09:00:00.000Z' }] }),
    );
    expect(due()).toBe('2026-12-20T09:00:00.000Z');
  });

  it('writes each relation under the way the issue reads it, and the comments by thread', () => {
    const store = issueStore();
    const row = store.row('issue', ISSUE);
    if (!row) throw new Error('No issue');
    const other = { ...row, id: 'other', number: 43, title: 'Other' };
    const comment = (id: string, parent: string | null, minute: number) => ({
      id,
      issue_id: ISSUE,
      author_id: BEN,
      body: id,
      parent_id: parent,
      resolved_at: null,
      resolved_by: null,
      edited_at: null,
      external_author: null,
      created_at: `2026-12-01T10:0${minute}:00.000Z`,
    });
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...issueRows,
        issue: [row, other],
        comment: [comment('first', null, 0), comment('second', null, 1), comment('reply', 'first', 2)],
        issue_relation: [
          {
            id: 'relation',
            workspace_id: issueRows.project[0]?.workspace_id ?? '',
            issue_id: 'other',
            related_issue_id: ISSUE,
            type: 'blocks',
            created_by: BEN,
            created_at: '2026-12-01T10:00:00.000Z',
          },
        ],
      }),
    );
    const [, line] = parseCsv(issuesCsv(new Query(store), [ISSUE], BEN)) ?? [];
    const cell = (name: string) => line?.[EXPORT_COLUMNS.indexOf(name)] ?? '';
    expect([cell('Blocks'), cell('Blocked by')]).toEqual(['', 'WEB-43']);
    expect(readComments(unguardCell(cell('Comments'))).map((read) => [read.body, read.reply])).toEqual([
      ['first', false],
      ['reply', true],
      ['second', false],
    ]);
  });

  it('gives an issue without a number yet no ID, and none as its sub-issue’s parent', () => {
    const store = issueStore();
    const row = store.row('issue', ISSUE);
    if (!row) throw new Error('No issue');
    const child = { ...row, id: 'child', number: 43, parent_id: ISSUE };
    store.batch((tx) => tx.replaceConfirmed({ ...issueRows, issue: [{ ...row, number: 0 }, child] }));
    const lines = parseCsv(issuesCsv(new Query(store), [ISSUE, 'child'], BEN)) ?? [];
    const column = (name: string) => lines.slice(1).map((line) => line[EXPORT_COLUMNS.indexOf(name)]);
    expect(column('ID')).toEqual(['', 'WEB-43']);
    expect(column('Parent')).toEqual(['', '']);
  });

  it('has no line for an issue that is not in the copy', () => {
    expect(parseCsv(issuesCsv(new Query(issueStore()), ['nothing'], BEN))).toHaveLength(1);
  });
});

describe('viewIssueIds', () => {
  const ids = (scope: Parameters<typeof viewIssueIds>[1]['scope']) =>
    viewIssueIds(new Query(listStore()), {
      scope,
      options: DEFAULT_DISPLAY_OPTIONS,
      layout: 'list',
      userId: BEN,
      filtered: false,
    });

  it('lists the issues of the scope, each once', () => {
    expect(ids({ projectId: WEB })).toContain(LOGIN);
    expect(new Set(ids({ projectId: WEB })).size).toBe(ids({ projectId: WEB }).length);
  });

  it('leaves out the projects of a team the person can’t see', () => {
    const team = listStore().row('project', WEB)?.team_id ?? '';
    expect(ids({ teamId: team, viewerId: BEN })).not.toContain(OPS_TASK);
  });
});

describe('csvFilename', () => {
  it('names the file after the view and the day', () => {
    expect(csvFilename('Ops / Zoë’s "view"', new Date(2026, 0, 5))).toBe('ops-zoë-s-view-issues-2026-01-05.csv');
    expect(csvFilename('…', new Date(2026, 0, 5))).toBe('thrustq-issues-2026-01-05.csv');
  });
});
