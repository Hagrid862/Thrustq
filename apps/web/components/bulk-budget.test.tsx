// @vitest-environment jsdom
/**
 * The budget of #453: status, assignee and labels of 50 issues of a project of 1,000, each in one step, through the real
 * list and the real sync engine, by keyboard (`Shift+J` fifty times, then `S`, `A`, `L`, a few letters and `Enter` in each picker; the time is `Enter`'s).
 *
 * As in `filters-budget.test.tsx` a wall-clock limit would only test the machine, so the test holds what does not depend on
 * it and prints the times:
 * - the work: each step is one update of the store and one queue write (the 50 issues' rows change in the same
 *   `store.batch`), and one push of 50 mutations;
 * - the DOM: the list puts a small window of rows in the page for 1,000 issues;
 * - a very generous limit (`HANG_LIMIT_MS`) that only a hang reaches.
 * The 100 ms of success criterion 7 is for a real browser: the number measured there is in docs/guides/performance.md.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFreshIndexedDb, WEB } from '../lib/local-db/testing';
import { indexTopic, rowTopic } from '../lib/store/indexes';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearToasts } from '../lib/toast';
import { clearSelectionMemory } from '../lib/use-selection';
import { closeEngines, issue, issueId, openBulk } from './bulk-testing';
import { ProjectIssueList } from './project-issue-list';

vi.mock('next/navigation', () => ({
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/acme',
}));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));

const ISSUES = 1_000;
const MARKED = 50;
const MAX_ROWS_IN_DOM = 80;
const HANG_LIMIT_MS = 5_000;

beforeEach(() => {
  useFreshIndexedDb();
  window.localStorage.clear();
  setViewportWidth(1440);
});
afterEach(() => {
  closeEngines();
  clearSelectionMemory();
  cleanup();
  clearToasts();
});

describe('bulk edit of 50 issues in a project of 1,000', () => {
  it('changes status, assignee and labels in one step each: one store update and one push', async () => {
    const issues = Array.from({ length: ISSUES }, (_, index) => issue(index + 1));
    const { user, store, server } = await openBulk(issues, <ProjectIssueList projectId={WEB} workspace="acme" />, {
      labels: false,
    });
    expect(document.querySelectorAll('[data-issue-id]').length).toBeLessThan(MAX_ROWS_IN_DOM);

    await user.keyboard(`j{Shift>}${'J'.repeat(MARKED - 1)}{/Shift}`);
    expect(document.querySelectorAll('[data-marked]').length).toBeLessThanOrEqual(MAX_ROWS_IN_DOM);
    await screen.findByText(`${MARKED} selected`);
    const ids = Array.from({ length: MARKED }, (_, index) => issueId(index + 1));

    // One watcher of the 50 issues' rows and of their labels: it is told once per batch of the store that changed any of them.
    let updates = 0;
    const topics = ids.flatMap((id) => [rowTopic('issue', id), indexTopic('labelsByIssue', id)]);
    for (const topic of topics) store.version(topic);
    store.watch({ notify: () => updates++ }, topics);

    const steps: [string, string, string, string][] = [
      ['status', 's', 'Change status of 50 issues', 'progress'],
      ['assignee', 'a', 'Assign 50 issues to', 'ben'],
      ['labels', 'l', 'Add labels to 50 issues', 'bug'],
    ];
    const times: Record<string, number> = {};
    for (const [name, key, listbox, typed] of steps) {
      await user.keyboard(key);
      await screen.findByRole('listbox', { name: listbox });
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
      await user.keyboard(typed);
      const before = updates;
      const requests = server.requests.length;
      const start = performance.now();
      await user.keyboard('{Enter}');
      times[name] = performance.now() - start;
      expect(updates - before, `${name}: one update of the store`).toBe(1);
      // The push follows a queue write of 50 entries that shares the thread with the re-render: on a busy machine that
      // takes more than `waitFor`'s 1 s.
      await waitFor(() => expect(server.requests.length).toBe(requests + 1), { timeout: HANG_LIMIT_MS });
      expect(server.requests.at(-1), `${name}: one push of 50 mutations`).toHaveLength(MARKED);
      // The labels picker stays open to toggle more; `Esc` closes it (the other two closed with the pick).
      if (name === 'labels') await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    }

    expect(ids.every((id) => store.row('issue', id)?.status === 'in_progress')).toBe(true);
    expect(ids.every((id) => store.row('issue', id)?.assignee_id !== null)).toBe(true);
    expect(store.rows('issue_label').filter((link) => ids.includes(link.issue_id))).toHaveLength(MARKED);
    expect(document.querySelectorAll('[data-issue-id]').length).toBeLessThan(MAX_ROWS_IN_DOM);
    for (const time of Object.values(times)) expect(time).toBeLessThan(HANG_LIMIT_MS);
    console.info(
      `bulk edit of ${MARKED} of ${ISSUES} issues, from Enter to the rows and the queue (jsdom, user-event included): ` +
        Object.entries(times)
          .map(([name, ms]) => `${name} ${ms.toFixed(0)} ms`)
          .join(', '),
    );
    // The whole walk (1,000 issues, three pickers, user-event) takes more than the default 5 s on a loaded CI runner. The
    // budget it checks is `HANG_LIMIT_MS` per step, not the length of the test.
  }, 60_000);
});
