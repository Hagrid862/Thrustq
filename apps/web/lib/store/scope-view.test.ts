import { describe, expect, it } from 'vitest';
import { TEAM } from '../local-db/testing';
import { ANA_TASK, KEYS, LOGIN, listStore, OLD_TASK } from './list-fixture';
import { Query, selectIssueGroups, selectScopeIssueCount, selectTeamOfPerson } from './query';
import { ANA, BEN, CAL, OTHER_TEAM } from './sidebar-fixture';

// What the lists of #110 read: an assignee's issues (My issues), a team's, and the team a page address names.

const store = listStore();
const run = <T>(select: (query: Query) => T) => select(new Query(store));
const all = (scope: Parameters<typeof selectIssueGroups>[1]) =>
  run((query) => selectIssueGroups(query, scope)).flatMap((group) => group.issueIds);

describe('My issues', () => {
  it('holds the person’s issues across projects, and nobody else’s', () => {
    expect(new Set(all({ assigneeId: BEN }))).toEqual(new Set([LOGIN, KEYS, OLD_TASK]));
  });

  it('keeps the issues of an archived project (archiving only stops writes)', () => {
    expect(all({ assigneeId: BEN })).toContain(OLD_TASK);
  });

  it('groups by status, active work first', () => {
    const groups = run((query) => selectIssueGroups(query, { assigneeId: BEN }));
    expect(groups.map((group) => group.status)).toEqual([
      'triage',
      'in_progress',
      'in_review',
      'todo',
      'backlog',
      'done',
      'canceled',
      'duplicate',
    ]);
    expect(groups[1]?.issueIds).toEqual([LOGIN]);
  });

  it('counts them in every status', () => {
    expect(run((query) => selectScopeIssueCount(query, { assigneeId: BEN }))).toBe(3);
    expect(run((query) => selectScopeIssueCount(query, { assigneeId: CAL }))).toBe(0);
  });
});

describe('a team’s list', () => {
  it('holds the issues of all the team’s projects, assigned or not, and not another team’s', () => {
    const ids = new Set(all({ teamId: TEAM }));
    expect(ids.has(LOGIN)).toBe(true);
    expect(ids.has(ANA_TASK)).toBe(true);
    expect(ids.size).toBe(6);
    expect(all({ teamId: OTHER_TEAM })).toHaveLength(1);
  });

  it('leaves out the projects the viewer can’t see, even when the copy holds them', () => {
    expect(all({ teamId: TEAM, viewerId: BEN })).toHaveLength(5);
    expect(all({ teamId: TEAM, viewerId: ANA })).toHaveLength(6);
    expect(run((query) => selectScopeIssueCount(query, { teamId: TEAM, viewerId: BEN }))).toBe(5);
    expect(run((query) => selectScopeIssueCount(query, { teamId: TEAM, viewerId: ANA }))).toBe(6);
  });

  it('keeps the issues of an archived project', () => {
    expect(all({ teamId: TEAM, viewerId: BEN })).toContain(OLD_TASK);
  });
});

describe('selectTeamOfPerson', () => {
  const team = (teamId: string, userId: string) => run((query) => selectTeamOfPerson(query, teamId, userId))?.id;

  it('finds the teams a member is in, and every team for an owner', () => {
    expect(team(TEAM, BEN)).toBe(TEAM);
    expect(team(OTHER_TEAM, ANA)).toBe(OTHER_TEAM);
    expect(team(TEAM, ANA)).toBe(TEAM);
  });

  it('finds nothing for a team the person is not in, like one that does not exist', () => {
    expect(team(OTHER_TEAM, BEN)).toBeUndefined();
    expect(team(TEAM, CAL)).toBeUndefined();
    expect(team('01939000-0000-7000-8000-0000000000ff', ANA)).toBeUndefined();
  });
});
