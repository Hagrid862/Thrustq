import { describe, expect, it } from 'vitest';
import { id, WEB } from '../local-db/testing';
import {
  Query,
  selectMoveTargets,
  selectProjectViewers,
  selectSidebarProjects,
  selectSidebarTeams,
  selectTeamOfPerson,
  selectVisibleTeams,
  selectWorkspaceRole,
} from './query';
import { ANA, APPS, BEN, CAL, DEE, OLD, OTHER_TEAM, SECURITY, sidebarStore, TEAM } from './sidebar-fixture';

// What the sidebar lists (#91): the teams and projects a person can see, from the local copy.

const store = sidebarStore();
const run = <T>(select: (query: Query) => T) => select(new Query(store));
const teams = (userId: string) => run((query) => selectSidebarTeams(query, userId)).map((team) => team.name);
const projects = (teamId: string, userId: string) =>
  run((query) => selectSidebarProjects(query, teamId, userId)).map((project) => project.name);

describe('sidebar selectors', () => {
  it('reads the role of a current member, and none for a former or unknown person', () => {
    expect(run((query) => selectWorkspaceRole(query, ANA))).toBe('owner');
    expect(run((query) => selectWorkspaceRole(query, BEN))).toBe('member');
    expect(run((query) => selectWorkspaceRole(query, DEE))).toBeNull();
    expect(run((query) => selectWorkspaceRole(query, 'nobody'))).toBeNull();
  });

  it('lists every team for an owner, and only their own for a member', () => {
    expect(teams(ANA)).toEqual(['Apps', 'Web']);
    expect(teams(BEN)).toEqual(['Web']);
    expect(teams(CAL)).toEqual([]);
    expect(teams(DEE)).toEqual([]);
  });

  it('never lists a private project the person is not in, even when the local copy holds it', () => {
    const names = projects(TEAM, BEN);
    expect(names).toContain('Security');
    expect(names).not.toContain('Ops');
    // Cal is in Ops's rows but not in the team: the rule needs both.
    expect(projects(TEAM, CAL)).toEqual([]);
  });

  it('shows an owner every non-archived project, private ones included', () => {
    expect(projects(TEAM, ANA)).toEqual(['Triage', 'Ops', 'Security', 'Website']);
  });

  it('hides archived projects for everyone', () => {
    for (const userId of [ANA, BEN]) expect(projects(TEAM, userId)).not.toContain('Old');
    expect(run((query) => query.row('project', OLD))?.archived_at).not.toBeNull();
  });

  it('puts the Triage project first, then the others by name', () => {
    expect(projects(TEAM, BEN)).toEqual(['Triage', 'Security', 'Website']);
  });

  it('lists nothing in a team the person is not in', () => {
    expect(projects(OTHER_TEAM, BEN)).toEqual([]);
    expect(projects(OTHER_TEAM, ANA)).toEqual(['Mobile']);
  });

  it('follows a change: removing Ben from the private project drops it from his list', () => {
    const own = sidebarStore();
    const memberRow = id('c11');
    const visible = () => selectSidebarProjects(new Query(own), TEAM, BEN).map((project) => project.id);
    expect(visible()).toContain(SECURITY);
    own.batch((tx) => tx.deleteConfirmed('project_member', memberRow));
    expect(visible()).not.toContain(SECURITY);
  });

  describe('a public team', () => {
    const opened = (role: 'member' | 'admin' | 'guest') => {
      const own = sidebarStore();
      own.batch((tx) => {
        const team = new Query(own).row('team', OTHER_TEAM);
        const memberId = new Query(own).lookup('workspaceMemberByUser', BEN);
        const member = memberId ? new Query(own).row('workspace_member', memberId) : undefined;
        if (!team || !member) throw new Error('fixture');
        tx.putConfirmed('team', { ...team, access: 'public' });
        tx.putConfirmed('workspace_member', { ...member, role });
      });
      return new Query(own);
    };

    it.each(['member', 'admin'] as const)('is one a %s can see and open, but not one of their own', (role) => {
      const query = opened(role);
      expect(selectVisibleTeams(query, BEN).map((team) => team.name)).toEqual(['Apps', 'Web']);
      expect(selectSidebarTeams(query, BEN).map((team) => team.name)).toEqual(['Web']);
      expect(selectTeamOfPerson(query, OTHER_TEAM, BEN)?.id).toBe(OTHER_TEAM);
      expect(selectSidebarProjects(query, OTHER_TEAM, BEN).map((project) => project.name)).toEqual(['Mobile']);
    });

    it('lets everyone but a guest be picked on its public projects', () => {
      const viewers = (role: 'member' | 'guest') => selectProjectViewers(opened(role), APPS).map((user) => user.id);
      expect(viewers('member')).toContain(BEN);
      expect(viewers('guest')).not.toContain(BEN);
    });

    it('is not there for a guest who is not in it', () => {
      const query = opened('guest');
      expect(selectVisibleTeams(query, BEN).map((team) => team.name)).toEqual(['Web']);
      expect(selectTeamOfPerson(query, OTHER_TEAM, BEN)).toBeUndefined();
      expect(selectSidebarProjects(query, OTHER_TEAM, BEN)).toEqual([]);
    });
  });

  describe('move targets', () => {
    const targets = (userId: string, projectId: string) =>
      run((query) => selectMoveTargets(query, userId, projectId)).map(({ team, projects: list }) => [
        team.name,
        list.map((project) => project.name),
      ]);

    it('lists the projects an owner sees across teams, grouped by team, without the current one or archived ones', () => {
      expect(targets(ANA, WEB)).toEqual([
        ['Apps', ['Mobile']],
        ['Web', ['Ops', 'Security', 'Website']],
      ]);
      expect(targets(ANA, APPS)).toEqual([['Web', ['Triage', 'Ops', 'Security', 'Website']]]);
    });

    it('lists only the projects a member can see, and leaves out a team that has none', () => {
      expect(targets(BEN, WEB)).toEqual([['Web', ['Security', 'Website']]]);
      expect(targets(CAL, WEB)).toEqual([]);
      expect(targets(DEE, WEB)).toEqual([]);
    });

    it('never lists a private project the person is not in, nor an archived one', () => {
      const names = targets(BEN, WEB).flatMap(([, list]) => list);
      expect(names).not.toContain('Ops');
      expect(names).not.toContain('Old');
      expect(OLD).toBeTruthy();
    });
  });
});
