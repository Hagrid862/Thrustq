// @vitest-environment jsdom
/**
 * The budget of #165: reading 5,000 issues from the local database into memory and rendering a selector result.
 * The bounds are generous for slow CI runners; the measured times are in the PR and printed below.
 */

import { act, cleanup, render, screen } from '@testing-library/react';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { applyPullChanges, openLocalDatabase } from '../local-db';
import { ANA, BEN, id, pull, rows, upsert, useFreshIndexedDb, WORKSPACE } from '../local-db/testing';
import { StoreProvider, useIssue, useIssueGroups } from './hooks';
import { loadStore } from './load';
import { Store } from './store';

const ISSUES = 5_000;
const PROJECTS = 10;
const STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'] as const;
const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const;

/** Load and first render, in ms. A laptop needs about 40, 12 and 4; CI runners are about 4x slower. */
const LOAD_BUDGET = 1_000;
const RENDER_BUDGET = 250;
const UPDATE_BUDGET = 100;

const projectId = (p: number) => id(`c${(p + 16).toString(16)}`);

function issue(i: number): SyncRow<'issue'> {
  const project = i % PROJECTS;
  const number = Math.floor(i / PROJECTS) + 1;
  return {
    ...rows.issue(id(`1${i.toString(16).padStart(5, '0')}`), projectId(project), number),
    status: STATUSES[i % STATUSES.length] as SyncRow<'issue'>['status'],
    priority: PRIORITIES[i % PRIORITIES.length] as SyncRow<'issue'>['priority'],
    assignee_id: i % 3 === 0 ? ANA : i % 3 === 1 ? BEN : null,
    description: 'Lorem ipsum dolor sit amet. '.repeat(10),
    created_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
  };
}

const VISIBLE_ROWS = 50;

function Row({ id: issueId }: { id: string }) {
  const row = useIssue(issueId);
  return <li>{row?.title}</li>;
}

/** The first screen of a project list: group headers with counts, the first rows (the list is virtualized). */
function ProjectList({ projectId: project }: { projectId: string }) {
  const groups = useIssueGroups({ projectId: project });
  const first = groups.flatMap((group) => group.issueIds).slice(0, VISIBLE_ROWS);
  return (
    <>
      {groups.map((group) => (
        <h2 key={group.status}>{`${group.status} ${group.issueIds.length}`}</h2>
      ))}
      <ul>
        {first.map((issueId) => (
          <Row key={issueId} id={issueId} />
        ))}
      </ul>
    </>
  );
}

describe('5,000 issues', () => {
  afterEach(cleanup);

  it('load into memory and render a selector result within budget', async () => {
    useFreshIndexedDb();
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    const issues = Array.from({ length: ISSUES }, (_, i) => issue(i));
    await applyPullChanges(
      db,
      pull('1', [
        ...Array.from({ length: PROJECTS }, (_, p) =>
          upsert('project', rows.project(projectId(p), `P${String.fromCharCode(65 + p)}`)),
        ),
        ...issues.map((row) => upsert('issue', row)),
        ...issues.map((row, i) =>
          upsert(
            'issue_alias',
            rows.alias(id(`2${i.toString(16).padStart(5, '0')}`), row.id, row.project_id, row.number),
          ),
        ),
      ]),
      { resultMarkAtSend: 0 },
    );

    const store = new Store();
    let start = performance.now();
    await loadStore(store, db);
    const load = performance.now() - start;

    start = performance.now();
    render(
      <StoreProvider store={store}>
        <ProjectList projectId={projectId(0)} />
      </StoreProvider>,
    );
    const firstRender = performance.now() - start;
    expect(screen.getAllByRole('listitem')).toHaveLength(VISIBLE_ROWS);

    const target = store.groupIds('issuesByProjectStatus', `${projectId(0)}:in_progress`)[0] as string;
    start = performance.now();
    act(() => {
      store.batch((tx) =>
        tx.addLayers([
          {
            id: 'm1',
            apply: (view) => {
              const row = view.get('issue', target);
              if (row) view.put('issue', { ...row, title: 'Changed', status: 'done' });
            },
          },
        ]),
      );
    });
    const update = performance.now() - start;

    console.info(
      `5,000 issues: load ${load.toFixed(0)} ms, first render ${firstRender.toFixed(0)} ms, optimistic update ${update.toFixed(1)} ms`,
    );
    expect(load).toBeLessThan(LOAD_BUDGET);
    expect(firstRender).toBeLessThan(RENDER_BUDGET);
    expect(update).toBeLessThan(UPDATE_BUDGET);
  });
});
