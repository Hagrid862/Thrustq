import { describe, expect, it } from 'vitest';
import { id } from '../local-db/testing';
import { pageTarget } from './scope';

const team = id('b1');

describe('pageTarget', () => {
  it.each([
    [`/acme/team/${team}`, { kind: 'team', teamId: team }],
    [`/acme/settings/teams/${team}`, { kind: 'team', teamId: team }],
    ['/acme/project/WEB', { kind: 'project', prefix: 'WEB' }],
    ['/acme/project/web/settings', { kind: 'project', prefix: 'WEB' }],
  ])('reads %s as a team or project page', (pathname, target) => {
    expect(pageTarget(pathname)).toEqual(target);
  });

  it.each([
    ['/acme/my-issues'],
    ['/acme/settings/members'],
    ['/acme/settings/teams'],
    ['/acme/settings/teams/web'],
    [`/acme/settings/teams/${team}/more`],
    [`/acme/settings/labels/${team}`],
    ['/acme/issue/WEB-42'],
    ['/acme/team/not-an-id'],
    ['/acme/project/W'],
    [`/acme/team/${team}/other`],
    [`/acme/team/${team}/settings/more`],
    ['/acme/team'],
    ['/'],
    [''],
    [null],
  ])('keeps %s on the workspace', (pathname) => {
    expect(pageTarget(pathname)).toEqual({ kind: 'workspace' });
  });
});
