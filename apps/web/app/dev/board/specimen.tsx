'use client';

import type { IssueStatus, SyncRow } from '@thrustq/shared';
import { useMemo } from 'react';
import { ProjectBoard } from '../../../components/project-board';
import { ShellContent } from '../../../components/shell-content';
import { StoreProvider } from '../../../lib/store/hooks';
import { Store } from '../../../lib/store/store';

const uuid = (kind: number, n: number) =>
  `01939000-0000-7000-${kind.toString(16).padStart(4, '0')}-${n.toString(16).padStart(12, '0')}`;

const PROJECT = uuid(3, 1);
const PEOPLE = ['Ana Kowalska', 'Ben Hart', 'Cal Reyes', 'Dee Marsh'];
// Skewed on purpose: one column holds hundreds, as the 1,000 issue budget allows.
const STATUSES: IssueStatus[] = ['todo', 'todo', 'todo', 'backlog', 'in_progress', 'in_review', 'done', 'canceled'];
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
  'A very long title that goes on and on to show the clamp where the card has no more room for it at all, and then some more words',
];

/** A workspace with one project of `count` issues, as the local copy would hold it: for looking at the board, not tests. */
export function boardStore(count: number): Store {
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
    ...label,
    created_at: at,
    updated_at: at,
  }));
  const issues: SyncRow<'issue'>[] = [];
  const issueLabels: SyncRow<'issue_label'>[] = [];
  const comments: SyncRow<'comment'>[] = [];
  for (let index = 0; index < count; index++) {
    const issueId = uuid(4, index + 1);
    const parent = index % 11 === 5 && index > 11 ? uuid(4, index - 4) : null;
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
      parent_id: parent,
      due_date: index % 3 === 0 ? `2026-12-${String((index % 27) + 1).padStart(2, '0')}` : null,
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
    for (let comment = 0; comment < (index % 5 === 0 ? (index % 3) + 1 : 0); comment++) {
      comments.push({
        id: uuid(8, index * 4 + comment + 1),
        issue_id: issueId,
        author_id: uuid(2, 1),
        body: 'Looks right.',
        edited_at: null,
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
          created_at: at,
          updated_at: at,
        },
      ],
      label: labels,
      issue: issues,
      issue_label: issueLabels,
      comment: comments,
    });
    tx.setStatus('ready');
  });
  return store;
}

/** The project board in the content card on its own, with `count` issues. `/dev/board?n=1000` is the 1,000 issue budget. */
export function BoardSpecimen({ count }: { count: number }) {
  const store = useMemo(() => boardStore(count), [count]);
  return (
    <div className="flex h-screen flex-col bg-surface-bg p-8">
      <StoreProvider store={store}>
        <ShellContent>
          <ProjectBoard projectId={PROJECT} workspace="acme" />
        </ShellContent>
      </StoreProvider>
    </div>
  );
}
