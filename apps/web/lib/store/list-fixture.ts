/**
 * Issues across projects for the tests of My issues and the team list (#110), on top of the sidebar's workspace
 * (`sidebar-fixture.ts`): Ben's work in Triage, in the private Security and in the archived Old; Ana's issue in Triage;
 * an unassigned one in Website; one in the private Ops, which Ben can't see, and one in the other team's Mobile.
 * Imported only by tests.
 */
import { id, rows, WEB } from '../local-db/testing';
import { APPS, BEN, OLD, OPS, SECURITY, sidebarRows, WEBSITE } from './sidebar-fixture';
import { Store } from './store';
import type { TableRows } from './tables';

export const LOGIN = id('d11');
export const KEYS = id('d12');
export const OLD_TASK = id('d13');
export const ANA_TASK = id('d14');
export const LOOSE = id('d15');
export const OPS_TASK = id('d16');
export const APP_TASK = id('d17');

const issue = (issueId: string, projectId: string, number: number, title: string, extra = {}) => ({
  ...rows.issue(issueId, projectId, number),
  title,
  ...extra,
});

export const listRows = {
  ...sidebarRows,
  issue: [
    issue(LOGIN, WEB, 1, 'Fix the login', { assignee_id: BEN, status: 'in_progress' as const }),
    issue(KEYS, SECURITY, 1, 'Rotate keys', { assignee_id: BEN, status: 'todo' as const }),
    issue(OLD_TASK, OLD, 1, 'Wind it down', { assignee_id: BEN, status: 'todo' as const }),
    issue(ANA_TASK, WEB, 2, 'Plan the quarter', { assignee_id: sidebarRows.user[0]?.id, status: 'todo' as const }),
    issue(LOOSE, WEBSITE, 1, 'Pick a font', { status: 'backlog' as const }),
    issue(OPS_TASK, OPS, 1, 'Restore the backup', { assignee_id: sidebarRows.user[0]?.id }),
    issue(APP_TASK, APPS, 1, 'Ship the app', { assignee_id: sidebarRows.user[0]?.id }),
  ],
};

export function listStore(overrides: TableRows = {}): Store {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...listRows, ...overrides });
    tx.setStatus('ready');
  });
  return store;
}
