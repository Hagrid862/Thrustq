import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { RESERVED_WORKSPACE_SLUGS, WORKSPACE_SLUG_PATTERN } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import {
  firstRunPath,
  isCycleNumber,
  isIssueRef,
  isProjectPrefix,
  isSavedViewId,
  isTeamId,
  isWorkspaceSlug,
  routePatterns,
  routes,
} from './routes';

const appDir = path.join(import.meta.dirname, '../app/(app)');

describe('routes', () => {
  it('builds every address under the workspace', () => {
    expect(routes.workspace('acme')).toBe('/acme');
    expect(routes.inbox('acme')).toBe('/acme/inbox');
    expect(routes.myIssues('acme')).toBe('/acme/my-issues');
    expect(routes.team('acme', 't1')).toBe('/acme/team/t1');
    expect(routes.teamSettings('acme', 't1')).toBe('/acme/settings/teams/t1');
    expect(routes.cycle('acme', 't1', 3)).toBe('/acme/team/t1/cycle/3');
    expect(routes.cycles('acme', 't1')).toBe('/acme/team/t1/cycles');
    expect(routes.project('acme', 'WEB')).toBe('/acme/project/WEB');
    expect(routes.projectSettings('acme', 'WEB')).toBe('/acme/project/WEB/settings');
    expect(routes.issue('acme', 'WEB-42')).toBe('/acme/issue/WEB-42');
    expect(routes.view('acme', 'v1')).toBe('/acme/views/v1');
    expect(routes.settings('acme')).toBe('/acme/settings');
    expect(routes.members('acme')).toBe('/acme/settings/members');
    expect(routes.profile('acme')).toBe('/acme/settings/profile');
    expect(routes.tokens('acme')).toBe('/acme/settings/tokens');
    expect(routes.notifications('acme')).toBe('/acme/settings/notifications');
  });

  it('marks the first run on the Triage project address', () => {
    expect(firstRunPath('acme', 'ACM')).toBe('/acme/project/ACM?first-run');
  });

  it('encodes each value once, so it stays one segment', () => {
    expect(routes.team('acme', 'a/b')).toBe('/acme/team/a%2Fb');
    expect(routes.issue('acme', '../x')).toBe('/acme/issue/..%2Fx');
  });

  it('has a page in app/(app) for each pattern of the route table', () => {
    for (const pattern of Object.values(routePatterns)) {
      expect(existsSync(path.join(appDir, pattern, 'page.tsx')), pattern).toBe(true);
    }
  });

  it('lists every pattern in the README route table', () => {
    const readme = readFileSync(path.join(import.meta.dirname, '../README.md'), 'utf8');
    for (const pattern of Object.values(routePatterns)) expect(readme).toContain(`\`${pattern}\``);
  });

  it('matches each builder to its pattern', () => {
    const values = { workspace: 'acme', teamId: 't1', number: '3', prefix: 'WEB', issue: 'WEB-42', viewId: 'v1' };
    const fill = (pattern: string) => pattern.replace(/\[(\w+)\]/g, (_, name: keyof typeof values) => values[name]);
    expect(routes.workspace('acme')).toBe(fill(routePatterns.workspace));
    expect(routes.inbox('acme')).toBe(fill(routePatterns.inbox));
    expect(routes.myIssues('acme')).toBe(fill(routePatterns.myIssues));
    expect(routes.teams('acme')).toBe(fill(routePatterns.teams));
    expect(routes.team('acme', 't1')).toBe(fill(routePatterns.team));
    expect(routes.teamSettings('acme', 't1')).toBe(fill(routePatterns.teamSettings));
    expect(routes.cycle('acme', 't1', 3)).toBe(fill(routePatterns.cycle));
    expect(routes.cycles('acme', 't1')).toBe(fill(routePatterns.cycles));
    expect(routes.project('acme', 'WEB')).toBe(fill(routePatterns.project));
    expect(routes.projectSettings('acme', 'WEB')).toBe(fill(routePatterns.projectSettings));
    expect(routes.issue('acme', 'WEB-42')).toBe(fill(routePatterns.issue));
    expect(routes.view('acme', 'v1')).toBe(fill(routePatterns.view));
    expect(routes.settings('acme')).toBe(fill(routePatterns.settings));
    expect(routes.members('acme')).toBe(fill(routePatterns.members));
    expect(routes.profile('acme')).toBe(fill(routePatterns.profile));
    expect(routes.tokens('acme')).toBe(fill(routePatterns.tokens));
    expect(routes.webhooks('acme')).toBe(fill(routePatterns.webhooks));
    expect(routes.importIssues('acme')).toBe(fill(routePatterns.importIssues));
    expect(routes.notifications('acme')).toBe(fill(routePatterns.notifications));
  });
});

describe('isCycleNumber', () => {
  it('accepts a positive whole number', () => {
    for (const value of ['1', '7', '120']) expect(isCycleNumber(value), value).toBe(true);
  });

  it('refuses anything else', () => {
    for (const value of ['', '0', '01', '-1', '1.5', '1e3', 'x', '1 ', '12345678901']) {
      expect(isCycleNumber(value), value).toBe(false);
    }
  });
});

describe('isWorkspaceSlug', () => {
  it('accepts the slug rule of the data model', () => {
    expect(isWorkspaceSlug('a')).toBe(true);
    expect(isWorkspaceSlug('acme-2')).toBe(true);
    expect(isWorkspaceSlug('a'.repeat(40))).toBe(true);
  });

  it('refuses anything else, and the segments the app uses itself', () => {
    for (const value of [
      '',
      'Acme',
      '-acme',
      'a'.repeat(41),
      'favicon.ico',
      'a b',
      'api',
      'dev',
      'invite',
      'sign-in',
      'unsubscribe',
      '_next',
    ]) {
      expect(isWorkspaceSlug(value), value).toBe(false);
    }
  });
});

/**
 * The first path segments that `app/` answers with a page or a route of its own. A route group `(name)` adds no
 * segment, so its folders count too. A name no slug can match (`[workspace]`, `sw.js`, `_private`, `@slot`) can't
 * clash with a workspace.
 */
function topLevelSegments(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      if (entry.name.startsWith('(')) return topLevelSegments(path.join(dir, entry.name));
      return WORKSPACE_SLUG_PATTERN.test(entry.name) ? [entry.name] : [];
    });
}

describe('the top-level pages of app/', () => {
  it('are all reserved, so no workspace can take their address (#499)', () => {
    const segments = topLevelSegments(path.join(import.meta.dirname, '../app'));
    expect(segments).toContain('invite');
    expect(segments.filter((segment) => !RESERVED_WORKSPACE_SLUGS.includes(segment))).toEqual([]);
  });
});

describe('isIssueRef', () => {
  it('accepts an issue ID or a UUID', () => {
    expect(isIssueRef('WEB-42')).toBe(true);
    expect(isIssueRef('ABCDE-1')).toBe(true);
    expect(isIssueRef('0190f5c2-7a1b-7c3d-8e4f-0123456789ab')).toBe(true);
  });

  it('refuses anything else', () => {
    for (const value of ['web-42', 'W-1', 'ABCDEF-1', 'WEB-0', 'WEB-', 'WEB', '42']) {
      expect(isIssueRef(value), value).toBe(false);
    }
  });
});

describe('isProjectPrefix', () => {
  it('accepts 2 to 5 capitals only', () => {
    expect(isProjectPrefix('WEB')).toBe(true);
    expect(isProjectPrefix('AB')).toBe(true);
    expect(isProjectPrefix('A')).toBe(false);
    expect(isProjectPrefix('ABCDEF')).toBe(false);
    expect(isProjectPrefix('web')).toBe(false);
  });
});

describe('isTeamId', () => {
  it('accepts a UUID only', () => {
    expect(isTeamId('0190f5c2-7a1b-7c3d-8e4f-0123456789ab')).toBe(true);
    expect(isTeamId('team')).toBe(false);
    expect(isTeamId('0190F5C2-7A1B-7C3D-8E4F-0123456789AB')).toBe(false);
  });
});

describe('isSavedViewId', () => {
  it('accepts a UUID only', () => {
    expect(isSavedViewId('0190f5c2-7a1b-7c3d-8e4f-0123456789ab')).toBe(true);
    expect(isSavedViewId('my-view')).toBe(false);
  });
});
