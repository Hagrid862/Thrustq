/**
 * Every online-only action of ADR 0002's offline table, right column ("Needs a connection"), uses the one guard
 * (#201). The actions are the mutations of the shared registry marked `online: true`; this test finds who sends them
 * and fails when a screen decides "online" in its own way.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { mutationRegistry } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';

const root = path.join(import.meta.dirname, '../..');

function sources(dir: string): string[] {
  return readdirSync(path.join(root, dir), { recursive: true })
    .map(String)
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => path.join(dir, file));
}

const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const components = sources('components');
const libs = sources('lib');

/** The right column of the table, one name per row of actions. */
const ONLINE_ONLY = [
  'cycle.end',
  'cycle.rename',
  'cycle.set_dates',
  'cycle.set_description',
  'document.move',
  'document.restore',
  'document.subscribe',
  'document.unsubscribe',
  'document_template.create',
  'document_template.delete',
  'document_template.update',
  'initiative.add_project',
  'initiative.create',
  'initiative.delete',
  'initiative.remove_project',
  'initiative.subscribe',
  'initiative.unsubscribe',
  'initiative.update',
  'initiative_update.create',
  'initiative_update.delete',
  'initiative_update.edit',
  'issue.move',
  'issue.restore',
  'issue_template.create',
  'issue_template.delete',
  'issue_template.update',
  'label.create',
  'label.delete',
  'label.merge',
  'label.update',
  'milestone.create',
  'milestone.delete',
  'milestone.update',
  'project.archive',
  'project.create',
  'project.rename',
  'project.set_access',
  'project.set_overview',
  'project.unarchive',
  'project_member.add',
  'project_member.remove',
  'project_update.create',
  'project_update.delete',
  'project_update.edit',
  'project_update_comment.create',
  'project_update_comment.delete',
  'project_update_comment.edit',
  'project_update_reaction.add',
  'project_update_reaction.remove',
  'team.create',
  'team.join',
  'team.leave',
  'team.rename',
  'team.set_access',
  'team.set_cycle_options',
  'team.set_cycle_settings',
  'team.set_estimate_scale',
  'team.set_lifecycle_settings',
  'team.set_parent',
  'team.set_sla_rules',
  'team.set_triage',
  'team_member.add',
  'team_member.remove',
  'team_status.create',
  'team_status.delete',
  'team_status.reorder',
  'team_status.update',
  'user.set_name',
  'workspace.delete',
  'workspace.leave',
  'workspace.rename',
  'workspace.restore',
  'workspace_member.remove',
  'workspace_member.set_role',
];

const onlineNames = () => mutationRegistry.names.filter((name) => mutationRegistry.get(name)?.online);

/**
 * What a screen reads to know it may send one: the guard, the issue mutation hooks that wrap it (`useIssueMutation`,
 * `useIssueEditing` on top of it for one issue, and `useBulkChange` for several), the `RenameForm` that asks it, or an
 * `online` prop from a parent that does (the dialogs of the members, team and project pages, which these checks cover
 * as parents).
 */
const usesGuard = (source: string) =>
  /\buse(ConnectionGuard|IssueMutation|IssueEditing|BulkChange)\(/.test(source) ||
  source.includes('<RenameForm') ||
  /\bonline: boolean;/.test(source);

describe('the one needs-a-connection guard', () => {
  it('covers exactly the online-only mutations of the registry (add a row here when one is added)', () => {
    expect([...onlineNames()].sort()).toEqual(ONLINE_ONLY);
  });

  it('is used by every component that sends an online-only mutation, directly or through its helper', () => {
    const senders = [...components, ...libs.filter((file) => !file.startsWith('lib/sync/'))].filter((file) =>
      onlineNames().some((name) => read(file).includes(`'${name}'`)),
    );
    expect(senders.length).toBeGreaterThan(0);
    const screens = new Set<string>();
    for (const file of senders) {
      if (file.startsWith('components/')) {
        screens.add(file);
        continue;
      }
      // A helper in `lib/`: the components that import it send through it.
      const module = path.basename(file).replace(/\.tsx?$/, '');
      for (const component of components) {
        if (new RegExp(`from '[^']*/${module}'`).test(read(component))) screens.add(component);
      }
    }
    const without = [...screens].filter((file) => !usesGuard(read(file)));
    expect(without).toEqual([]);
  });

  it('is the only place that says "Needs a connection" or reads the connection state of an action', () => {
    const allowed = new Set([
      'lib/sync/connection-guard.ts',
      // The indicator and its announcer show the state itself.
      'components/sync-indicator.tsx',
      'components/sync-announcer.tsx',
      // The list's own offline state (before the first pull), not an action.
      'lib/project/view-state.ts',
    ]);
    const offenders: string[] = [];
    for (const file of [...components, ...libs.filter((file) => !file.startsWith('lib/sync/'))]) {
      if (allowed.has(file) || file.startsWith('app/')) continue;
      const source = read(file);
      if (source.includes("'Needs a connection'") || /state\s*[!=]==\s*'(offline|error)'/.test(source)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
