import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { issueCreate, issueSetStatus, type MutationHandlers, mutationRegistry } from './mutations.js';
import { createMutationRegistry, defineMutation } from './registry.js';

const id = (suffix: string) => `01939000-0000-7000-8000-${suffix.padStart(12, '0')}`;
const valid = (name: string, args: unknown) => mutationRegistry.get(name)?.args.safeParse(args).success;

describe('the mutation registry', () => {
  it('fails when a name is registered twice', () => {
    const again = defineMutation({
      name: 'issue.set_status',
      args: z.strictObject({}),
      result: z.object({}),
      online: true,
    });
    expect(() => createMutationRegistry([issueCreate, issueSetStatus, again])).toThrow(
      'The mutation "issue.set_status" is registered twice',
    );
  });

  it('has the named mutations of the data model, with the online ones marked', () => {
    const online = mutationRegistry.definitions.filter((definition) => definition.online).map((d) => d.name);
    expect(mutationRegistry.names).toHaveLength(138);
    expect(online).toEqual([
      'document.move',
      'document.restore',
      'document.subscribe',
      'document.unsubscribe',
      'document_template.create',
      'document_template.update',
      'document_template.delete',
      'issue.move',
      'issue.restore',
      'label.create',
      'label.update',
      'label.delete',
      'label.merge',
      'user.set_name',
      'workspace.rename',
      'workspace.leave',
      'workspace.delete',
      'workspace.restore',
      'workspace_member.set_role',
      'workspace_member.remove',
      'team.create',
      'team.set_access',
      'team.set_parent',
      'team.join',
      'team.leave',
      'team.rename',
      'team_member.add',
      'team_member.remove',
      'team.set_cycle_settings',
      'team_status.create',
      'team_status.update',
      'team_status.delete',
      'team_status.reorder',
      'team.set_estimate_scale',
      'team.set_triage',
      'team.set_sla_rules',
      'team.set_lifecycle_settings',
      'cycle.rename',
      'team.set_cycle_options',
      'cycle.set_description',
      'cycle.set_dates',
      'cycle.end',
      'project.create',
      'project.rename',
      'project.set_access',
      'project.archive',
      'project_member.add',
      'project_member.remove',
      'project.set_overview',
      'project.unarchive',
      'milestone.create',
      'milestone.update',
      'milestone.delete',
      'project_update.create',
      'project_update.edit',
      'project_update.delete',
      'project_update_comment.create',
      'project_update_comment.edit',
      'project_update_comment.delete',
      'project_update_reaction.add',
      'project_update_reaction.remove',
      'initiative.create',
      'initiative.update',
      'initiative.delete',
      'initiative.subscribe',
      'initiative.unsubscribe',
      'initiative.add_project',
      'initiative.remove_project',
      'initiative_update.create',
      'initiative_update.edit',
      'initiative_update.delete',
      'issue_template.create',
      'issue_template.update',
      'issue_template.delete',
    ]);
  });

  it('answers undefined for an unknown name', () => {
    expect(mutationRegistry.get('issue.set_status_v9')).toBeUndefined();
    expect(mutationRegistry.has('issue.set_status')).toBe(true);
    expect(mutationRegistry.get('issue.set_status').online).toBe(false);
  });

  it('gives every mutation a schema that converts to OpenAPI', () => {
    for (const definition of mutationRegistry.definitions) {
      expect(() => z.toJSONSchema(definition.args, { target: 'openapi-3.0' })).not.toThrow();
      expect(() => z.toJSONSchema(definition.result, { target: 'openapi-3.0' })).not.toThrow();
    }
  });

  it('types a handler per name', () => {
    type Handler = MutationHandlers<{ userId: string }>['issue.create'];
    const handler: Handler = async (args) => ({ number: args.title.length });
    expect(handler).toBeTypeOf('function');
  });
});

describe('mutation arguments', () => {
  it('refuse keys that are not listed', () => {
    expect(valid('issue.set_status', { issue_id: id('d1'), status: 'done' })).toBe(true);
    expect(valid('issue.set_status', { issue_id: id('d1'), status: 'done', priority: 'low' })).toBe(false);
    expect(valid('assignment.mark_all_seen', {})).toBe(true);
    expect(valid('assignment.mark_all_seen', { issue_id: id('d1') })).toBe(false);
  });

  it('need UUID v7 for IDs a mutation creates', () => {
    expect(valid('comment.create', { id: id('e2'), issue_id: id('d4'), body: 'Only in Safari.' })).toBe(true);
    const v4 = '01939000-0000-4000-8000-0000000000e2';
    expect(valid('comment.create', { id: v4, issue_id: id('d4'), body: 'Only in Safari.' })).toBe(false);
  });

  it('allow null only where the spec says so', () => {
    expect(valid('issue.set_assignee', { issue_id: id('d1'), assignee_id: null })).toBe(true);
    expect(valid('issue.set_parent', { issue_id: id('d1'), parent_id: null })).toBe(true);
    expect(valid('issue.set_status', { issue_id: id('d1'), status: null })).toBe(false);
    expect(valid('issue.create', { id: id('d4'), project_id: id('c1'), title: 'A', description: null })).toBe(false);
  });

  it('name a relation by two different issues and a known type, and refuse a relation of an issue to itself', () => {
    const base = { issue_id: id('d1'), related_issue_id: id('d2'), type: 'blocks' };
    for (const name of ['issue_relation.add', 'issue_relation.remove'] as const) {
      expect(valid(name, base)).toBe(true);
      expect(valid(name, { ...base, type: 'related' })).toBe(true);
      expect(valid(name, { ...base, type: 'duplicate_of' })).toBe(true);
      expect(valid(name, { ...base, type: 'parent' })).toBe(false);
      expect(valid(name, { ...base, related_issue_id: id('d1') })).toBe(false);
      // The row's id is the server's, never an argument.
      expect(valid(name, { ...base, id: id('e2') })).toBe(false);
    }
  });

  it('name the notification, the issue or the type, and nothing else: the owner is the person', () => {
    expect(valid('notification.mark_read', { notification_id: id('a9') })).toBe(true);
    expect(valid('notification.mark_unread', { notification_id: id('a9') })).toBe(true);
    expect(valid('notification.mark_read', {})).toBe(false);
    expect(valid('notification.mark_read', { notification_id: id('a9'), user_id: id('a1') })).toBe(false);
    expect(valid('notification.mark_all_read', {})).toBe(true);
    expect(valid('notification.mark_all_read', { issue_id: id('d1') })).toBe(false);
    for (const name of ['issue.subscribe', 'issue.unsubscribe'] as const) {
      expect(valid(name, { issue_id: id('d1') })).toBe(true);
      expect(valid(name, { issue_id: id('d1'), user_id: id('a1') })).toBe(false);
    }
  });

  it('need a known type and at least one switch in notification_preference.set', () => {
    expect(valid('notification_preference.set', { type: 'commented', email: true })).toBe(true);
    expect(valid('notification_preference.set', { type: 'assigned', in_app: false, email: false })).toBe(true);
    expect(valid('notification_preference.set', { type: 'commented' })).toBe(false);
    expect(valid('notification_preference.set', { type: 'unknown', email: true })).toBe(false);
    expect(valid('notification_preference.set', { type: 'commented', email: 'yes' })).toBe(false);
    expect(valid('notification_preference.set', { type: 'commented', email: true, user_id: id('a1') })).toBe(false);
  });

  it('need a status and a boolean in preference.set_group_collapsed, and never the person (#449)', () => {
    expect(valid('preference.set_group_collapsed', { status: 'backlog', collapsed: true })).toBe(true);
    expect(valid('preference.set_group_collapsed', { status: 'done', collapsed: false })).toBe(true);
    expect(valid('preference.set_group_collapsed', { status: 'backlog' })).toBe(false);
    expect(valid('preference.set_group_collapsed', { status: 'open', collapsed: true })).toBe(false);
    expect(valid('preference.set_group_collapsed', { status: 'backlog', collapsed: 'yes' })).toBe(false);
    expect(valid('preference.set_group_collapsed', { status: 'backlog', collapsed: true, user_id: id('a1') })).toBe(
      false,
    );
  });

  it('name a favorite by kind and target, and never the person (#699)', () => {
    const target = { kind: 'issue', target_id: id('d1') };
    expect(valid('favorite.add', target)).toBe(true);
    expect(valid('favorite.remove', target)).toBe(true);
    expect(valid('favorite.move', { ...target, before_target_id: null })).toBe(true);
    expect(valid('favorite.move', { ...target, before_target_id: id('d2') })).toBe(true);
    expect(valid('favorite.move', target)).toBe(false);
    expect(valid('favorite.add', { ...target, kind: 'team' })).toBe(false);
    expect(valid('favorite.add', { ...target, user_id: id('a1') })).toBe(false);
  });

  it('tie saved view scopes to project_id and team_id', () => {
    const base = { id: id('f9'), name: 'Mine', filters: { status: ['todo'] }, layout: 'board' };
    expect(valid('saved_view.create', { ...base, scope: 'project', project_id: id('c1') })).toBe(true);
    expect(valid('saved_view.create', { ...base, scope: 'project' })).toBe(false);
    expect(valid('saved_view.create', { ...base, scope: 'team', team_id: id('b1') })).toBe(true);
    expect(valid('saved_view.create', { ...base, scope: 'team', project_id: id('c1') })).toBe(false);
    expect(valid('saved_view.create', { ...base, scope: 'my_issues' })).toBe(true);
    expect(valid('saved_view.create', { ...base, scope: 'my_issues', team_id: id('b1') })).toBe(false);
  });

  it('check saved view filters', () => {
    const base = { id: id('f9'), name: 'Mine', scope: 'my_issues', layout: 'list' };
    expect(valid('saved_view.create', { ...base, filters: { assignee_ids: [null, id('a1')] } })).toBe(true);
    expect(valid('saved_view.create', { ...base, filters: { status: ['blocked'] } })).toBe(false);
    expect(valid('saved_view.create', { ...base, filters: { sort: 'title' } })).toBe(false);
  });

  it('take v2 saved view filters beside the MVP shape, under the same mutation names (#420)', () => {
    const base = { id: id('f9'), name: 'Mine', scope: 'my_issues', layout: 'list' };
    const v2 = (conditions: unknown[], match = 'any') => ({ version: 2, match, conditions });
    const some = { field: 'status', op: 'is_none_of', values: ['done'] };
    expect(valid('saved_view.create', { ...base, filters: v2([some]) })).toBe(true);
    expect(valid('saved_view.create', { ...base, filters: v2([]) })).toBe(true);
    expect(valid('saved_view.create', { ...base, filters: v2([{ field: 'label', op: 'is_empty' }]) })).toBe(true);
    expect(
      valid('saved_view.create', { ...base, filters: v2([{ field: 'assignee', op: 'is_any_of', values: [null] }]) }),
    ).toBe(true);
    expect(valid('saved_view.update', { saved_view_id: id('f9'), filters: v2([some], 'all') })).toBe(true);
    // Mixed shapes, a wrong value for the field, values on an `is_empty`, and no values on `is_any_of` are refused.
    expect(valid('saved_view.create', { ...base, filters: { ...v2([some]), status: ['todo'] } })).toBe(false);
    expect(
      valid('saved_view.create', { ...base, filters: v2([{ field: 'status', op: 'is_any_of', values: ['x'] }]) }),
    ).toBe(false);
    expect(valid('saved_view.create', { ...base, filters: v2([{ field: 'label', op: 'is_empty', values: [] }]) })).toBe(
      false,
    );
    expect(
      valid('saved_view.create', { ...base, filters: v2([{ field: 'status', op: 'is_any_of', values: [] }]) }),
    ).toBe(false);
    expect(valid('saved_view.create', { ...base, filters: v2([some], 'some') })).toBe(false);
    expect(valid('saved_view.create', { ...base, filters: { version: 4, match: 'all', conditions: [] } })).toBe(false);
    const many = Array.from({ length: 21 }, () => some);
    expect(valid('saved_view.create', { ...base, filters: v2(many) })).toBe(false);
  });

  it('need at least one change in saved_view.update', () => {
    expect(valid('saved_view.update', { saved_view_id: id('f9'), layout: 'list' })).toBe(true);
    expect(valid('saved_view.update', { saved_view_id: id('f9') })).toBe(false);
  });

  it('take member_ids only for private projects', () => {
    const project = { id: id('c4'), team_id: id('b1'), name: 'Website', prefix: 'SITE' };
    expect(valid('project.create', { ...project, access: 'public' })).toBe(true);
    expect(valid('project.create', { ...project, access: 'public', member_ids: [] })).toBe(false);
    expect(valid('project.create', { ...project, access: 'private', member_ids: [id('a1')] })).toBe(true);
    expect(valid('project.create', { ...project, access: 'private' })).toBe(true);
    expect(valid('project.set_access', { project_id: id('c3'), access: 'public' })).toBe(true);
    expect(valid('project.set_access', { project_id: id('c3'), access: 'private' })).toBe(false);
    expect(valid('project.set_access', { project_id: id('c3'), access: 'private', member_ids: [] })).toBe(true);
  });

  it('limit ID arrays to 100, and member_ids to 500', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => id(`a${i.toString(16).padStart(3, '0')}`));
    const issue = { id: id('d4'), project_id: id('c1'), title: 'Labels' };
    expect(valid('issue.create', { ...issue, label_ids: ids(100) })).toBe(true);
    expect(valid('issue.create', { ...issue, label_ids: ids(101) })).toBe(false);
    const team = { id: id('b9'), name: 'Ops', default_project: { id: id('c9'), prefix: 'OPS' } };
    expect(valid('team.create', { ...team, member_ids: ids(500) })).toBe(true);
    expect(valid('team.create', { ...team, member_ids: ids(501) })).toBe(false);
  });

  it('check prefixes', () => {
    const team = { id: id('b9'), name: 'Ops', member_ids: [] };
    expect(valid('team.create', { ...team, default_project: { id: id('c9'), prefix: 'OPS' } })).toBe(true);
    expect(valid('team.create', { ...team, default_project: { id: id('c9'), prefix: 'ops' } })).toBe(false);
    expect(valid('team.create', { ...team, default_project: { id: id('c9'), prefix: 'OPERATIONS' } })).toBe(false);
  });
});
