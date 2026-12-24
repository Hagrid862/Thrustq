import { DEFAULT_DISPLAY_OPTIONS } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { BEN, WEB } from '../local-db/testing';
import { ISSUE, issueRows, issueStore } from '../store/issue-fixture';
import { LOGIN, listStore, OPS_TASK } from '../store/list-fixture';
import { Query } from '../store/query';
import { parseCsv } from './csv';
import { csvFilename, EXPORT_COLUMNS, issuesCsv, viewIssueIds } from './export-issues';

describe('issuesCsv', () => {
  it('writes a line for each issue, with names where the row has ids', () => {
    const [header, line, ...rest] = parseCsv(issuesCsv(new Query(issueStore()), [ISSUE])) ?? [];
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

  it('gives an issue without a number yet no ID, and none as its sub-issue’s parent', () => {
    const store = issueStore();
    const row = store.row('issue', ISSUE);
    if (!row) throw new Error('No issue');
    const child = { ...row, id: 'child', number: 43, parent_id: ISSUE };
    store.batch((tx) => tx.replaceConfirmed({ ...issueRows, issue: [{ ...row, number: 0 }, child] }));
    const lines = parseCsv(issuesCsv(new Query(store), [ISSUE, 'child'])) ?? [];
    const column = (name: string) => lines.slice(1).map((line) => line[EXPORT_COLUMNS.indexOf(name)]);
    expect(column('ID')).toEqual(['', 'WEB-43']);
    expect(column('Parent')).toEqual(['', '']);
  });

  it('has no line for an issue that is not in the copy', () => {
    expect(parseCsv(issuesCsv(new Query(issueStore()), ['nothing']))).toHaveLength(1);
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
