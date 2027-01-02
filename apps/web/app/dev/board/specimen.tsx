'use client';

import {
  type IssueStatus,
  type MutatorContext,
  type OfflineMutationName,
  optimisticMutators,
  type SyncRow,
} from '@thrustq/shared';
import { useMemo } from 'react';
import { ProjectBoard } from '../../../components/project-board';
import { ShellContent } from '../../../components/shell-content';
import { StoreProvider } from '../../../lib/store/hooks';
import { Store } from '../../../lib/store/store';
import type { SyncEngine } from '../../../lib/sync';
import { SyncEngineProvider } from '../../../lib/sync/provider';
import { showRollbackNotices } from '../../../lib/sync/rollbacks';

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
    description: '',
    parent_id: null,
    is_group: false,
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
    for (let comment = 0; comment < (index % 5 === 0 ? (index % 3) + 1 : 0); comment++) {
      comments.push({
        id: uuid(8, index * 4 + comment + 1),
        issue_id: issueId,
        author_id: uuid(2, 1),
        body: 'Looks right.',
        edited_at: null,
        created_at: at,
        parent_id: null,
        resolved_at: null,
        resolved_by: null,
        external_author: null,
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
      comment: comments,
    });
    tx.setStatus('ready');
  });
  return store;
}

const IDLE = { state: 'idle', pending: 0, stopped: null, hasCopy: true } as const;

/**
 * A stand-in for the sync engine, so dragging works on the specimen: `mutate` applies the shared optimistic mutator to
 * the store. With `refuse`, the "server" answers `forbidden` a moment later, the move is rolled back and the same
 * toast the engine raises names the issue (try `/dev/board?refuse=1`).
 */
function specimenEngine(store: Store, refuse: boolean): SyncEngine {
  let count = 0;
  const mutate = async (name: OfflineMutationName, args: Record<string, unknown>) => {
    const mutationId = `specimen-${++count}`;
    const mutator = optimisticMutators[name] as (view: never, args: unknown, context: MutatorContext) => void;
    const context = {
      userId: uuid(2, 1),
      workspaceId: uuid(1, 1),
      mutationId,
      at: new Date().toISOString(),
      result: null,
    };
    store.batch((tx) =>
      tx.addLayers([{ id: mutationId, apply: (view) => mutator(view as never, args, context as MutatorContext) }]),
    );
    const settled = new Promise<{ status: 'applied'; result: Record<string, never> } | { status: 'rejected' }>(
      (resolve) =>
        setTimeout(() => {
          if (!refuse) return resolve({ status: 'applied', result: {} });
          const issue = store.row('issue', String(args.issue_id));
          store.batch((tx) => tx.removeLayers([mutationId]));
          showRollbackNotices([
            {
              mutationId,
              name,
              args,
              reason: { kind: 'rejected', code: 'forbidden' },
              issue: issue ? { id: issue.id, key: `WEB-${issue.number}` } : null,
            },
          ]);
          resolve({ status: 'rejected' });
        }, 600),
    );
    return { mutationId, settled };
  };
  return {
    mutate,
    subscribeStatus: () => () => {},
    getStatus: () => IDLE,
  } as unknown as SyncEngine;
}

/**
 * The project board in the content card on its own, with `count` issues. `/dev/board?n=1000` is the 1,000 issue budget.
 * Cards can be dragged (#192): the changes live in the page only, and `refuse` makes every one be refused.
 */
export function BoardSpecimen({ count, refuse = false }: { count: number; refuse?: boolean }) {
  const store = useMemo(() => boardStore(count), [count]);
  const engine = useMemo(() => specimenEngine(store, refuse), [store, refuse]);
  return (
    <div className="flex h-screen flex-col bg-surface-bg p-2">
      <StoreProvider store={store}>
        <SyncEngineProvider value={engine}>
          <ShellContent>
            <ProjectBoard projectId={PROJECT} workspace="acme" />
          </ShellContent>
        </SyncEngineProvider>
      </StoreProvider>
    </div>
  );
}
