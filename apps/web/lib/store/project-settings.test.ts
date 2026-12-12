import { describe, expect, it } from 'vitest';
import { id, rows } from '../local-db/testing';
import { countAssignedIssues, Query, selectProjectByPrefix, selectProjectMembers } from './query';
import { ANA, BEN, OPS, SECURITY, sidebarRows, WEBSITE } from './sidebar-fixture';
import { Store } from './store';
import type { TableRows } from './tables';

function storeWith(extra: Partial<TableRows> = {}): Store {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...sidebarRows, ...extra });
    tx.setStatus('ready');
  });
  return store;
}

const issue = (issueId: string, projectId: string, number: number, assignee: string | null, status = 'todo') => ({
  ...rows.issue(issueId, projectId, number),
  assignee_id: assignee,
  status,
});

describe('the project settings selectors', () => {
  it('finds a project by its prefix, in any letter case, and nothing for another prefix', () => {
    const query = new Query(storeWith());
    expect(selectProjectByPrefix(query, 'SITE')?.id).toBe(WEBSITE);
    expect(selectProjectByPrefix(query, 'site')?.id).toBe(WEBSITE);
    expect(selectProjectByPrefix(query, 'NOPE')).toBeUndefined();
  });

  it("lists a private project's members who are current in the workspace, by name", () => {
    const query = new Query(storeWith());
    // Ben and Dee are listed in Security; Dee left the workspace.
    expect(selectProjectMembers(query, SECURITY).map((user) => user.name)).toEqual(['Ben']);
  });

  it('lists a member who is not in the team, and has no list for a public project', () => {
    const query = new Query(storeWith());
    // Cal is listed in Ops but is not in the team: the server's rule keeps them out, the page just shows the rows.
    expect(selectProjectMembers(query, OPS).map((user) => user.name)).toEqual(['Cal']);
    expect(selectProjectMembers(query, WEBSITE)).toEqual([]);
  });

  it('counts the issues of a project assigned to a person, in every status', () => {
    const query = new Query(
      storeWith({
        issue: [
          issue(id('d1'), SECURITY, 1, BEN),
          issue(id('d2'), SECURITY, 2, BEN, 'done'),
          issue(id('d3'), SECURITY, 3, BEN, 'canceled'),
          issue(id('d4'), SECURITY, 4, ANA),
          issue(id('d5'), SECURITY, 5, null),
          issue(id('d6'), OPS, 1, BEN),
        ] as never,
      }),
    );
    expect(countAssignedIssues(query, SECURITY, BEN)).toBe(3);
    expect(countAssignedIssues(query, SECURITY, ANA)).toBe(1);
    expect(countAssignedIssues(query, OPS, BEN)).toBe(1);
    expect(countAssignedIssues(query, WEBSITE, BEN)).toBe(0);
  });
});
