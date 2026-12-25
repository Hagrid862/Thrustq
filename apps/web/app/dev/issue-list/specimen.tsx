'use client';

import type { IssueStatus, SyncRow } from '@thrustq/shared';
import { useMemo } from 'react';
import { ProjectIssueList } from '../../../components/project-issue-list';
import { ShellContent } from '../../../components/shell-content';
import { StoreProvider } from '../../../lib/store/hooks';
import { Store } from '../../../lib/store/store';

const uuid = (kind: number, n: number) =>
  `01939000-0000-7000-${kind.toString(16).padStart(4, '0')}-${n.toString(16).padStart(12, '0')}`;

const PROJECT = uuid(3, 1);
const PEOPLE = ['Ana Kowalska', 'Ben Hart', 'Cal Reyes', 'Dee Marsh'];
const STATUSES: IssueStatus[] = ['in_progress', 'in_review', 'todo', 'todo', 'backlog', 'backlog', 'done', 'canceled'];
const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const;
const LABELS = [
  { name: 'Bug', color: 'red' },
  { name: 'Feature', color: 'blue' },
  { name: 'Docs', color: 'green' },
  { name: 'Design', color: 'purple' },
  { name: 'Infra', color: 'orange' },
] as const;
const TITLES = [
  'Fix the login redirect after the session expires',
  'Rotate the signing keys',
  'List virtualization stutters on a long project',
  'Add keyboard shortcut for assigning',
  'Empty state copy',
  'A very long title that goes on and on to show the ellipsis where the row has no more room for it at all',
];

/** A workspace with one project of `count` issues, as the local copy would hold it: for looking at the list, not tests. */
export function demoStore(count: number): Store {
  const at = '2026-12-08T09:00:00.000Z';
  const workspace: SyncRow<'workspace'> = {
    id: uuid(1, 1),
    name: 'Acme',
    slug: 'acme',
    created_at: at,
    updated_at: at,
  };
  const labels: SyncRow<'label'>[] = LABELS.map((label, index) => ({
    id: uuid(6, index + 1),
    workspace_id: workspace.id,
    description: '',
    parent_id: null,
    is_group: false,
    ...label,
    created_at: at,
    updated_at: at,
  }));
  const issues: SyncRow<'issue'>[] = [];
  const issueLabels: SyncRow<'issue_label'>[] = [];
  for (let index = 0; index < count; index++) {
    const issueId = uuid(4, index + 1);
    issues.push({
      id: issueId,
      project_id: PROJECT,
      number: index + 1,
      title: `${TITLES[index % TITLES.length]} (${index + 1})`,
      description: '',
      description_version: 0,
      status: STATUSES[index % STATUSES.length] as IssueStatus,
      priority: PRIORITIES[index % PRIORITIES.length] as SyncRow<'issue'>['priority'],
      assignee_id: index % 4 === 3 ? null : uuid(2, (index % 4) + 1),
      creator_id: uuid(2, 1),
      parent_id: null,
      due_date: null,
      cycle_id: null,
      milestone_id: null,
      status_id: null,
      estimate: null,
      completed_at: null,
      archived_at: null,
      sla_started_at: null,
      sla_breaches_at: null,
      sla_completed_at: null,
      snoozed_until: null,
      created_at: new Date(Date.UTC(2026, 11, 1) - index * 3_600_000).toISOString(),
      updated_at: at,
    });
    for (let label = 0; label < (index + Math.floor(index / 8)) % 4; label++) {
      issueLabels.push({
        id: uuid(7, index * 4 + label + 1),
        issue_id: issueId,
        label_id: (labels[(index + label) % labels.length] as SyncRow<'label'>).id,
        created_at: at,
      });
    }
  }

  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      workspace: [workspace],
      user: PEOPLE.map((name, index) => ({ id: uuid(2, index + 1), email: `${index}@example.com`, name })),
      project: [
        {
          id: PROJECT,
          workspace_id: workspace.id,
          team_id: uuid(5, 1),
          name: 'Web',
          prefix: 'WEB',
          access: 'public',
          archived_at: null,
          description: '',
          icon: null,
          color: null,
          status: 'backlog',
          priority: 'none',
          lead_id: null,
          start_date: null,
          target_date: null,
          created_at: at,
          updated_at: at,
        },
      ],
      label: labels,
      issue: issues,
      issue_label: issueLabels,
    });
    tx.setStatus('ready');
  });
  return store;
}

/**
 * What a pull that reorders rows does: every issue takes the priority of the next one, so each group's order changes
 * and the rows move in the page while the selection stays on its issue (#109).
 */
export function reorderIssues(store: Store) {
  const issues = [...store.rows('issue')];
  store.batch((tx) => {
    issues.forEach((issue, index) => {
      const next = issues[(index + 1) % issues.length] as SyncRow<'issue'>;
      tx.putConfirmed('issue', { ...issue, priority: next.priority });
    });
  });
}

/** The project list in the content card on its own, with `count` issues. `/dev/issue-list?n=1000` is the 1,000 issue budget. */
export function IssueListSpecimen({ count }: { count: number }) {
  const store = useMemo(() => demoStore(count), [count]);
  return (
    <div className="flex h-screen flex-col bg-surface-bg p-8">
      <button
        type="button"
        onClick={() => reorderIssues(store)}
        className="mb-8 self-start rounded-6 border border-transparent px-8 py-4 text-small text-text-secondary shadow-control"
      >
        Simulate a pull that reorders rows
      </button>
      <StoreProvider store={store}>
        <ShellContent>
          <ProjectIssueList projectId={PROJECT} workspace="acme" />
        </ShellContent>
      </StoreProvider>
    </div>
  );
}
