/**
 * A small workspace for the sidebar's tests (#91): who sees what. Imported only by tests.
 *
 * Ana owns it. Ben is in team Web and in the private project Security; Cal is a member in no team; Dee left.
 * Web has Triage (its default), Security (private, Ben), Ops (private, nobody but owners), Old (archived) and
 * Website (public). Apps is another team Ben isn't in, with one public project.
 */
import type { SyncRow } from '@thrustq/shared';
import { ANA, BEN, id, rows, TEAM, WEB, WORKSPACE } from '../local-db/testing';
import { Store } from './store';
import type { TableRows } from './tables';

export const CAL = id('a3');
export const DEE = id('a4');
export const OTHER_TEAM = id('b2');
export const SECURITY = id('c2');
export const OPS = id('c3');
export const OLD = id('c4');
export const WEBSITE = id('c5');
export const APPS = id('c6');

const project = (projectId: string, prefix: string, name: string, extra: Partial<SyncRow<'project'>> = {}) => ({
  ...rows.project(projectId, prefix),
  name,
  ...extra,
});

export const sidebarRows = {
  workspace: [rows.workspace()],
  user: [rows.user(ANA, 'Ana'), rows.user(BEN, 'Ben'), rows.user(CAL, 'Cal'), rows.user(DEE, 'Dee')],
  workspace_member: [
    rows.workspaceMember(id('a11'), ANA, 'owner'),
    rows.workspaceMember(id('a12'), BEN),
    rows.workspaceMember(id('a13'), CAL),
    rows.workspaceMember(id('a14'), DEE, 'member', '2026-12-07T09:00:00.000Z'),
  ],
  team: [
    { ...rows.team(), name: 'Web' },
    { ...rows.team(OTHER_TEAM), name: 'Apps', default_project_id: APPS },
  ],
  team_member: [
    { ...rows.teamMember(id('b3')), user_id: BEN },
    { ...rows.teamMember(id('b4')), user_id: DEE },
    { ...rows.teamMember(id('b5'), OTHER_TEAM), user_id: ANA },
  ],
  project: [
    project(WEB, 'WEB', 'Triage'),
    project(SECURITY, 'SEC', 'Security', { access: 'private' }),
    project(OPS, 'OPS', 'Ops', { access: 'private' }),
    project(OLD, 'OLD', 'Old', { archived_at: '2026-12-01T00:00:00.000Z' }),
    project(WEBSITE, 'SITE', 'Website'),
    project(APPS, 'APP', 'Mobile', { team_id: OTHER_TEAM }),
  ],
  project_member: [
    { ...rows.projectMember(id('c11'), SECURITY), user_id: BEN },
    // Dee is in a private project's rows but left the workspace; Cal is in a private project but not in its team.
    { ...rows.projectMember(id('c12'), SECURITY), user_id: DEE },
    { ...rows.projectMember(id('c13'), OPS), user_id: CAL },
  ],
} satisfies TableRows;

/**
 * A store holding everything above, as if the server sent it all: more than Ben may see, so a test checks what the
 * sidebar leaves out, not only what the server filtered.
 */
export function sidebarStore(overrides: TableRows = {}): Store {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...sidebarRows, ...overrides });
    tx.setStatus('ready');
  });
  return store;
}

export { ANA, BEN, TEAM, WORKSPACE };
