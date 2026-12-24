/**
 * One issue for the issue pickers' tests (#103), on top of the sidebar's workspace (`sidebar-fixture.ts`): WEB-42 in
 * Web's Triage, Todo, Medium, assigned to Ben, with the label Bug. Three labels in the workspace. Imported only by tests.
 */
import type { SyncRow } from '@thrustq/shared';
import { id, rows, WEB } from '../local-db/testing';
import { OPS, SECURITY, sidebarRows } from './sidebar-fixture';
import { Store } from './store';

export const ISSUE = id('d1');
/** An issue in the private project Security, assigned to nobody. */
export const SECURITY_ISSUE = id('d2');
export const BUG = id('e1');
export const FEATURE = id('e2');
export const DOCS = id('e3');

const at = '2026-12-08T09:00:00.000Z';
const label = (labelId: string, name: string, color: SyncRow<'label'>['color']): SyncRow<'label'> => ({
  id: labelId,
  workspace_id: sidebarRows.workspace[0]?.id as string,
  name,
  color,
  description: '',
  parent_id: null,
  is_group: false,
  created_at: at,
  updated_at: at,
});

export const issueRows = {
  ...sidebarRows,
  issue: [
    { ...rows.issue(ISSUE, WEB, 42), title: 'Fix the login', assignee_id: id('a2'), priority: 'medium' as const },
    { ...rows.issue(SECURITY_ISSUE, SECURITY, 7), title: 'Rotate keys' },
  ],
  label: [label(BUG, 'Bug', 'red'), label(FEATURE, 'Feature', 'blue'), label(DOCS, 'Docs', 'green')],
  issue_label: [{ ...rows.issueLabel(id('f1'), ISSUE), label_id: BUG }],
};

export const OPS_PROJECT = OPS;

export function issueStore(): Store {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed(issueRows);
    tx.setStatus('ready');
  });
  return store;
}
