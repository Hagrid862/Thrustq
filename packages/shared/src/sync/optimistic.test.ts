import { describe, expect, it } from 'vitest';
import { mutationRegistry, type OfflineMutationName, type ParsedMutationArgs } from './mutations.js';
import {
  hasIssueNumber,
  type MutatorContext,
  optimisticGroupCollapseId,
  optimisticIssueLabelId,
  optimisticIssueRelationId,
  optimisticMutators,
  optimisticNotificationSettingId,
  type SyncView,
  UNASSIGNED_ISSUE_NUMBER,
  uuid7Timestamp,
} from './optimistic.js';
import type { SyncEntity, SyncRow } from './rows.js';

const id = (suffix: string) => `01939000-0000-7000-8000-${suffix.padStart(12, '0')}`;
const ANA = id('a1');
const WORKSPACE = id('1');
const WEB = id('c1');
const ISSUE = id('d1');
/** A uuid7 made at 2026-12-08T09:00:00.000Z. */
const MUTATION = '01a254e1-9680-7000-8000-000000000101';
const AT = '2026-12-08T09:00:00.000Z';
const EARLIER = '2026-12-01T09:00:00.000Z';

/** A view over plain maps, as simple as a view gets. */
function mapView(initial: { [E in SyncEntity]?: SyncRow<E>[] } = {}) {
  const tables = new Map<SyncEntity, Map<string, SyncRow>>();
  const table = (entity: SyncEntity) => {
    let rows = tables.get(entity);
    if (!rows) {
      rows = new Map();
      tables.set(entity, rows);
    }
    return rows;
  };
  for (const [entity, rows] of Object.entries(initial)) {
    for (const row of rows) table(entity as SyncEntity).set(row.id, row);
  }
  const view: SyncView & { all: <E extends SyncEntity>(entity: E) => SyncRow<E>[] } = {
    get: (entity, rowId) => table(entity).get(rowId) as never,
    rows: (entity) => table(entity).values() as never,
    issueLabels: (issueId) =>
      [...(table('issue_label').values() as Iterable<SyncRow<'issue_label'>>)].filter(
        (row) => row.issue_id === issueId,
      ),
    put: (entity, row) => void table(entity).set(row.id, row),
    delete: (entity, rowId) => void table(entity).delete(rowId),
    all: (entity) => [...table(entity).values()] as never,
  };
  return view;
}

const issue = (overrides: Partial<SyncRow<'issue'>> = {}): SyncRow<'issue'> => ({
  id: ISSUE,
  project_id: WEB,
  number: 1,
  title: 'Login button does nothing',
  description: '',
  description_version: 0,
  status: 'todo',
  priority: 'none',
  assignee_id: null,
  creator_id: ANA,
  parent_id: null,
  due_date: null,
  cycle_id: null,
  milestone_id: null,
  status_id: null,
  estimate: null,
  completed_at: null,
  sla_started_at: null,
  sla_breaches_at: null,
  sla_completed_at: null,
  snoozed_until: null,
  archived_at: null,
  created_at: EARLIER,
  updated_at: EARLIER,
  ...overrides,
});

/** Runs a mutator the way a client does: arguments parsed by the shared schema, context from the entry. */
function run<N extends OfflineMutationName>(
  view: SyncView,
  name: N,
  args: unknown,
  result: MutatorContext<N>['result'] = null,
) {
  const parsed = mutationRegistry.get(name).args.parse(args) as ParsedMutationArgs<N>;
  const mutator = optimisticMutators[name] as (v: SyncView, a: unknown, c: MutatorContext<N>) => void;
  mutator(view, parsed, { userId: ANA, workspaceId: WORKSPACE, mutationId: MUTATION, at: AT, result });
}

describe('optimistic mutators', () => {
  it('exist for every offline mutation and for no online one', () => {
    const offline = mutationRegistry.definitions.filter((d) => !d.online).map((d) => d.name);
    expect(Object.keys(optimisticMutators).sort()).toEqual([...offline].sort());
  });

  it('take the time from the mutation_id, so a replay writes the same rows', () => {
    expect(uuid7Timestamp(MUTATION)).toBe(AT);
    expect(() => uuid7Timestamp('nope')).toThrow();
  });

  it('create an issue without a number until the result has it', () => {
    const view = mapView();
    const args = { id: ISSUE, project_id: WEB, title: '  Dark mode flickers  ', label_ids: [id('f1')] };
    run(view, 'issue.create', args);
    const created = view.get('issue', ISSUE);
    expect(created).toMatchObject({
      number: UNASSIGNED_ISSUE_NUMBER,
      title: 'Dark mode flickers',
      status: 'backlog',
      priority: 'none',
      creator_id: ANA,
      created_at: AT,
    });
    expect(created && hasIssueNumber(created)).toBe(false);
    expect(view.all('issue_label')).toEqual([
      { id: optimisticIssueLabelId(MUTATION, id('f1')), issue_id: ISSUE, label_id: id('f1'), created_at: AT },
    ]);

    const replayed = mapView();
    run(replayed, 'issue.create', args, { number: 7 });
    expect(replayed.get('issue', ISSUE)?.number).toBe(7);
    expect(hasIssueNumber({ number: 7 })).toBe(true);
  });

  it('set issue fields, and leave an unchanged value alone as the server does', () => {
    const view = mapView({ issue: [issue()] });
    run(view, 'issue.set_status', { issue_id: ISSUE, status: 'todo' });
    expect(view.get('issue', ISSUE)?.updated_at).toBe(EARLIER);

    run(view, 'issue.set_status', { issue_id: ISSUE, status: 'in_review' });
    run(view, 'issue.set_priority', { issue_id: ISSUE, priority: 'high' });
    run(view, 'issue.set_title', { issue_id: ISSUE, title: 'New title' });
    run(view, 'issue.set_assignee', { issue_id: ISSUE, assignee_id: ANA });
    run(view, 'issue.set_due_date', { issue_id: ISSUE, due_date: '2026-12-24' });
    expect(view.get('issue', ISSUE)).toEqual(
      issue({
        status: 'in_review',
        priority: 'high',
        title: 'New title',
        assignee_id: ANA,
        due_date: '2026-12-24',
        updated_at: AT,
      }),
    );
  });

  describe('triage and SLA (#708)', () => {
    const TEAM = id('b1');
    const project = { id: WEB, team_id: TEAM } as SyncRow<'project'>;
    const team = {
      id: TEAM,
      triage_enabled: true,
      sla_urgent_hours: 24,
      sla_high_hours: 48,
      sla_medium_hours: null,
      sla_low_hours: null,
    } as SyncRow<'team'>;
    const member = { id: id('b2'), team_id: TEAM, user_id: ANA } as SyncRow<'team_member'>;
    const NEW = '01a254e1-9680-7000-8000-000000000a01';
    const create = (view: SyncView, args: Record<string, unknown> = {}) => {
      run(view, 'issue.create', { id: NEW, project_id: WEB, title: 'New', ...args });
      return view.get('issue', NEW);
    };

    it('starts an issue of someone outside the team in triage, and counts its SLA from when it was made', () => {
      const outside = mapView({ project: [project], team: [team] });
      expect(create(outside, { priority: 'urgent' })).toMatchObject({
        status: 'triage',
        sla_started_at: AT,
        sla_breaches_at: '2026-12-09T09:00:00.000Z',
        sla_completed_at: null,
      });
      expect(create(mapView({ project: [project], team: [team], team_member: [member] }))).toMatchObject({
        status: 'backlog',
        sla_breaches_at: null,
      });
      expect(create(mapView({ project: [project], team: [{ ...team, triage_enabled: false }] }))?.status).toBe(
        'backlog',
      );
      expect(create(mapView({ project: [project], team: [team] }), { status: 'todo' })?.status).toBe('todo');
    });

    it('moves the deadline with the priority, keeps it when done and drops it when canceled', () => {
      const view = mapView({
        project: [project],
        team: [team],
        issue: [issue({ priority: 'urgent', sla_started_at: EARLIER, sla_breaches_at: AT })],
      });
      const now = () => view.get('issue', ISSUE);
      run(view, 'issue.set_priority', { issue_id: ISSUE, priority: 'high' });
      expect(now()).toMatchObject({ sla_started_at: EARLIER, sla_breaches_at: '2026-12-03T09:00:00.000Z' });
      run(view, 'issue.set_status', { issue_id: ISSUE, status: 'done' });
      expect(now()?.sla_completed_at).toBe(AT);
      run(view, 'issue.set_status', { issue_id: ISSUE, status: 'canceled' });
      expect(now()).toMatchObject({ sla_started_at: null, sla_breaches_at: null, sla_completed_at: null });
    });

    it('snoozes only an issue in triage, until a comment or another status ends it', () => {
      const until = '2027-01-05T09:00:00.000Z';
      const view = mapView({ project: [project], team: [team], issue: [issue({ status: 'triage' })] });
      const snoozed = () => view.get('issue', ISSUE)?.snoozed_until;
      run(view, 'issue.snooze', { issue_id: ISSUE, until });
      expect(snoozed()).toBe(until);
      run(view, 'comment.create', { id: NEW, issue_id: ISSUE, body: 'More news' });
      expect(snoozed()).toBeNull();
      run(view, 'issue.snooze', { issue_id: ISSUE, until });
      run(view, 'issue.set_status', { issue_id: ISSUE, status: 'backlog' });
      expect(snoozed()).toBeNull();
      run(view, 'issue.snooze', { issue_id: ISSUE, until });
      expect(snoozed()).toBeNull();
    });

    it('marks a duplicate with the status and the relation', () => {
      const other = id('d2');
      const view = mapView({ issue: [issue(), issue({ id: other, number: 2 })] });
      run(view, 'issue.mark_duplicate', { issue_id: ISSUE, duplicate_of_id: other });
      expect(view.get('issue', ISSUE)?.status).toBe('duplicate');
      expect([...view.rows('issue_relation')]).toEqual([
        expect.objectContaining({ issue_id: ISSUE, related_issue_id: other, type: 'duplicate_of' }),
      ]);
    });
  });

  it('gives an issue the status of its team, as the server does (#714)', () => {
    const TEAM = id('b1');
    const status = (statusId: string, category: SyncRow<'issue'>['status'], position = 0): SyncRow<'team_status'> => ({
      id: statusId,
      workspace_id: id('01'),
      team_id: TEAM,
      category,
      name: statusId,
      color: null,
      position,
      created_at: EARLIER,
      updated_at: EARLIER,
    });
    const view = mapView({
      issue: [issue({ status: 'in_progress', status_id: id('e1') })],
      project: [{ id: issue().project_id, team_id: TEAM } as SyncRow<'project'>],
      team_status: [status(id('e1'), 'in_progress'), status(id('e2'), 'in_progress', 1), status(id('e3'), 'done')],
    });
    const shown = () => view.get('issue', ISSUE);

    run(view, 'issue.set_status', { issue_id: ISSUE, status: 'in_progress', status_id: id('e2') });
    expect(shown()).toMatchObject({ status: 'in_progress', status_id: id('e2') });
    // The category alone keeps the status inside it, and gives another category its first.
    run(view, 'issue.set_status', { issue_id: ISSUE, status: 'in_progress' });
    expect(shown()?.status_id).toBe(id('e2'));
    run(view, 'issue.set_status', { issue_id: ISSUE, status: 'done' });
    expect(shown()?.status_id).toBe(id('e3'));
    // One the team does not have falls back to the category.
    run(view, 'issue.set_status', { issue_id: ISSUE, status: 'in_progress', status_id: id('e9') });
    expect(shown()).toMatchObject({ status: 'in_progress', status_id: id('e1') });
  });

  describe('issue.set_parent', () => {
    const TOP = id('d2');
    const OTHER_PROJECT = id('c2');
    const set = (view: ReturnType<typeof mapView>, issueId: string, parentId: string | null) =>
      run(view, 'issue.set_parent', { issue_id: issueId, parent_id: parentId });

    it('sets and clears the parent of an issue in the same project, and leaves the same parent alone', () => {
      const view = mapView({ issue: [issue(), issue({ id: TOP, number: 2 })] });
      set(view, ISSUE, TOP);
      expect(view.get('issue', ISSUE)).toEqual(issue({ parent_id: TOP, updated_at: AT }));
      set(view, ISSUE, null);
      expect(view.get('issue', ISSUE)).toEqual(issue({ updated_at: AT }));

      const withParent = mapView({ issue: [issue({ parent_id: TOP }), issue({ id: TOP, number: 2 })] });
      set(withParent, ISSUE, TOP);
      expect(withParent.get('issue', ISSUE)?.updated_at).toBe(EARLIER);
    });

    it('skips what the server rejects with invalid_parent, or answers not_found to', () => {
      const unchanged = (rows: SyncRow<'issue'>[], parentId: string) => {
        const view = mapView({ issue: rows });
        set(view, ISSUE, parentId);
        expect(view.get('issue', ISSUE)).toEqual(rows.find((row) => row.id === ISSUE));
      };
      // Itself, another project, a parent that has a parent, a parent not in the view.
      unchanged([issue()], ISSUE);
      unchanged([issue(), issue({ id: TOP, number: 2, project_id: OTHER_PROJECT })], TOP);
      unchanged([issue(), issue({ id: TOP, number: 2, parent_id: id('d3') }), issue({ id: id('d3'), number: 3 })], TOP);
      unchanged([issue()], TOP);
      // An issue that has sub-issues (a cycle, or a second level).
      unchanged([issue(), issue({ id: TOP, number: 2 }), issue({ id: id('d3'), number: 3, parent_id: ISSUE })], TOP);
    });

    it('still clears a parent whatever the view holds', () => {
      const view = mapView({ issue: [issue({ parent_id: TOP })] });
      set(view, ISSUE, null);
      expect(view.get('issue', ISSUE)?.parent_id).toBeNull();
    });
  });

  describe('issue.set_cycle', () => {
    const TEAM = id('b1');
    const OTHER_TEAM = id('b2');
    const CYCLE = id('9a');
    const NEXT_CYCLE = id('9b');
    const FOREIGN_CYCLE = id('9c');
    const project = (projectId: string, teamId: string): SyncRow<'project'> => ({
      id: projectId,
      workspace_id: WORKSPACE,
      team_id: teamId,
      name: 'Web',
      prefix: 'WEB',
      access: 'public',
      archived_at: null,
      description: '',
      icon: null,
      color: null,
      status: 'backlog',
      priority: 'none',
      lead_id: null,
      start_date: null,
      target_date: null,
      created_at: EARLIER,
      updated_at: EARLIER,
    });
    const cycle = (cycleId: string, teamId: string, number: number): SyncRow<'cycle'> => ({
      id: cycleId,
      workspace_id: WORKSPACE,
      team_id: teamId,
      number,
      name: null,
      starts_on: '2026-12-14',
      ends_on: '2026-12-27',
      description: '',
      created_at: EARLIER,
    });
    const rows = (cycleId: string | null = null) => ({
      project: [project(WEB, TEAM)],
      cycle: [cycle(CYCLE, TEAM, 1), cycle(NEXT_CYCLE, TEAM, 2), cycle(FOREIGN_CYCLE, OTHER_TEAM, 1)],
      issue: [issue({ cycle_id: cycleId })],
    });
    const set = (view: ReturnType<typeof mapView>, cycleId: string | null) =>
      run(view, 'issue.set_cycle', { issue_id: ISSUE, cycle_id: cycleId });

    it('puts the issue in a cycle of its team, moves it to another and takes it out', () => {
      const view = mapView(rows());
      set(view, CYCLE);
      expect(view.get('issue', ISSUE)).toEqual(issue({ cycle_id: CYCLE, updated_at: AT }));
      set(view, NEXT_CYCLE);
      expect(view.get('issue', ISSUE)?.cycle_id).toBe(NEXT_CYCLE);
      set(view, null);
      expect(view.get('issue', ISSUE)?.cycle_id).toBeNull();
    });

    it('leaves the cycle it already has alone, as the server does', () => {
      const view = mapView(rows(CYCLE));
      set(view, CYCLE);
      expect(view.get('issue', ISSUE)?.updated_at).toBe(EARLIER);
    });

    it('skips what the server rejects: a cycle of another team, or one the view does not have', () => {
      const view = mapView(rows(CYCLE));
      set(view, FOREIGN_CYCLE);
      set(view, id('9d'));
      expect(view.get('issue', ISSUE)).toEqual(issue({ cycle_id: CYCLE }));
    });

    it('still takes the issue out of its cycle whatever the view holds', () => {
      const view = mapView({ issue: [issue({ cycle_id: CYCLE })] });
      set(view, null);
      expect(view.get('issue', ISSUE)?.cycle_id).toBeNull();
    });

    it('is set by issue.create only for a cycle of the project’s team', () => {
      const created = (cycleId: string) => {
        const view = mapView({ project: rows().project, cycle: rows().cycle });
        run(view, 'issue.create', { id: ISSUE, project_id: WEB, title: 'New', cycle_id: cycleId });
        return view.get('issue', ISSUE)?.cycle_id;
      };
      expect(created(CYCLE)).toBe(CYCLE);
      expect(created(FOREIGN_CYCLE)).toBeNull();
    });
  });

  it('skip a target that is not in the view', () => {
    const view = mapView();
    run(view, 'issue.set_status', { issue_id: ISSUE, status: 'done' });
    run(view, 'comment.create', { id: id('e1'), issue_id: ISSUE, body: 'Hi' });
    run(view, 'issue.add_label', { issue_id: ISSUE, label_id: id('f1') });
    expect(view.all('issue')).toEqual([]);
    expect(view.all('comment')).toEqual([]);
    expect(view.all('issue_label')).toEqual([]);
  });

  it('bump the description version, or take it from the result', () => {
    const view = mapView({ issue: [issue({ description_version: 3 })] });
    run(view, 'issue.set_description', { issue_id: ISSUE, description: 'Steps', base_version: 3 });
    expect(view.get('issue', ISSUE)).toMatchObject({ description: 'Steps', description_version: 4 });
    const confirmed = mapView({ issue: [issue({ description_version: 3 })] });
    run(
      confirmed,
      'issue.set_description',
      { issue_id: ISSUE, description: 'Steps', base_version: 3 },
      {
        description_version: 5,
      },
    );
    expect(confirmed.get('issue', ISSUE)?.description_version).toBe(5);
  });

  it('add a label once and remove it, also a confirmed one', () => {
    const label = id('f1');
    const confirmedRow = { id: id('91'), issue_id: ISSUE, label_id: label, created_at: EARLIER };
    const view = mapView({ issue: [issue()], issue_label: [confirmedRow] });
    run(view, 'issue.add_label', { issue_id: ISSUE, label_id: label });
    expect(view.all('issue_label')).toEqual([confirmedRow]);
    run(view, 'issue.remove_label', { issue_id: ISSUE, label_id: label });
    expect(view.all('issue_label')).toEqual([]);
    run(view, 'issue.add_label', { issue_id: ISSUE, label_id: label });
    expect(view.all('issue_label')).toHaveLength(1);
  });

  it('create, edit and delete comments by the person', () => {
    const view = mapView({ issue: [issue()] });
    run(view, 'comment.create', { id: id('e1'), issue_id: ISSUE, body: ' Only in Safari. ' });
    expect(view.get('comment', id('e1'))).toEqual({
      id: id('e1'),
      issue_id: ISSUE,
      author_id: ANA,
      body: ' Only in Safari. ',
      edited_at: null,
      created_at: AT,
      parent_id: null,
      resolved_at: null,
      resolved_by: null,
      external_author: null,
    });
    run(view, 'comment.edit', { comment_id: id('e1'), body: 'Also Firefox.' });
    expect(view.get('comment', id('e1'))).toMatchObject({ body: 'Also Firefox.', edited_at: AT });
    run(view, 'comment.delete', { comment_id: id('e1') });
    expect(view.get('comment', id('e1'))).toBeUndefined();
  });

  it('keep threads one level deep, and resolve only a thread’s first comment', () => {
    const view = mapView({ issue: [issue()] });
    run(view, 'comment.create', { id: id('e1'), issue_id: ISSUE, body: 'First.' });
    run(view, 'comment.create', { id: id('e2'), issue_id: ISSUE, body: 'A reply.', parent_id: id('e1') });
    run(view, 'comment.create', { id: id('e3'), issue_id: ISSUE, body: 'Too deep.', parent_id: id('e2') });
    run(view, 'comment.create', { id: id('e4'), issue_id: ISSUE, body: 'No thread.', parent_id: id('e9') });
    expect(view.all('comment').map((row) => [row.id, row.parent_id])).toEqual([
      [id('e1'), null],
      [id('e2'), id('e1')],
    ]);
    run(view, 'comment.set_resolved', { comment_id: id('e2'), resolved: true });
    expect(view.get('comment', id('e2'))).toMatchObject({ resolved_at: null, resolved_by: null });
    run(view, 'comment.set_resolved', { comment_id: id('e1'), resolved: true });
    expect(view.get('comment', id('e1'))).toMatchObject({ resolved_at: AT, resolved_by: ANA });
    run(view, 'comment.set_resolved', { comment_id: id('e1'), resolved: false });
    expect(view.get('comment', id('e1'))).toMatchObject({ resolved_at: null, resolved_by: null });
  });

  it('add a reaction once per person, emoji and target, take it off, and drop a deleted comment’s', () => {
    const view = mapView({ issue: [issue()] });
    run(view, 'comment.create', { id: id('e1'), issue_id: ISSUE, body: 'First.' });
    run(view, 'reaction.add', { id: id('f1'), issue_id: ISSUE, comment_id: id('e1'), emoji: '👍' });
    run(view, 'reaction.add', { id: id('f2'), issue_id: ISSUE, comment_id: id('e1'), emoji: '👍' });
    run(view, 'reaction.add', { id: id('f3'), issue_id: ISSUE, emoji: '👍' });
    run(view, 'reaction.add', { id: id('f4'), issue_id: ISSUE, comment_id: id('e1'), emoji: '🎉' });
    expect(view.all('reaction').map((row) => [row.id, row.comment_id, row.emoji, row.user_id])).toEqual([
      [id('f1'), id('e1'), '👍', ANA],
      [id('f3'), null, '👍', ANA],
      [id('f4'), id('e1'), '🎉', ANA],
    ]);
    run(view, 'reaction.remove', { issue_id: ISSUE, comment_id: id('e1'), emoji: '👍' });
    expect(view.all('reaction').map((row) => row.id)).toEqual([id('f3'), id('f4')]);
    run(view, 'comment.delete', { comment_id: id('e1') });
    expect(view.all('reaction').map((row) => row.id)).toEqual([id('f3')]);
  });

  it('take the comments, reactions and git links of a deleted issue out of the view', () => {
    const link = { id: id('91'), issue_id: ISSUE } as SyncRow<'issue_git_link'>;
    const view = mapView({ issue: [issue()], issue_git_link: [link] });
    run(view, 'comment.create', { id: id('e1'), issue_id: ISSUE, body: 'First.' });
    run(view, 'reaction.add', { id: id('f1'), issue_id: ISSUE, comment_id: id('e1'), emoji: '👍' });
    run(view, 'reaction.add', { id: id('f2'), issue_id: ISSUE, emoji: '🎉' });
    run(view, 'issue.delete', { issue_id: ISSUE });
    const left = [view.all('issue'), view.all('comment'), view.all('reaction'), view.all('issue_git_link')];
    expect(left).toEqual([[], [], [], []]);
  });

  it('mark only the person’s unseen markers as seen', () => {
    const marker = (markerId: string, issueId: string, userId = ANA) => ({
      id: markerId,
      issue_id: issueId,
      user_id: userId,
      assigned_at: EARLIER,
      assignment_seen_at: null,
    });
    const view = mapView({
      assignment_marker: [marker(id('71'), ISSUE), marker(id('72'), id('d2')), marker(id('73'), id('d3'), id('a2'))],
    });
    run(view, 'assignment.mark_seen', { issue_id: ISSUE });
    expect(view.all('assignment_marker').map((m) => m.assignment_seen_at)).toEqual([AT, null, null]);
    run(view, 'assignment.mark_all_seen', {});
    expect(view.all('assignment_marker').map((m) => m.assignment_seen_at)).toEqual([AT, AT, null]);
  });

  it('create, update and delete saved views of the person', () => {
    const view = mapView();
    const viewId = id('5a');
    run(view, 'saved_view.create', {
      id: viewId,
      name: 'Mine',
      scope: 'project',
      project_id: WEB,
      filters: { status: ['todo'] },
      layout: 'list',
    });
    expect(view.get('saved_view', viewId)).toMatchObject({
      user_id: ANA,
      workspace_id: WORKSPACE,
      project_id: WEB,
      team_id: null,
      created_at: AT,
    });
    run(view, 'saved_view.update', { saved_view_id: viewId, layout: 'board' });
    expect(view.get('saved_view', viewId)).toMatchObject({ name: 'Mine', layout: 'board' });
    run(view, 'saved_view.delete', { saved_view_id: viewId });
    expect(view.get('saved_view', viewId)).toBeUndefined();
  });

  describe('shared views (#444)', () => {
    const TEAM_ID = id('b1');
    const view = (overrides: Partial<SyncRow<'saved_view'>> = {}): SyncRow<'saved_view'> => ({
      id: id('5b'),
      user_id: ANA,
      workspace_id: WORKSPACE,
      name: 'Sprint',
      scope: 'team',
      project_id: null,
      team_id: TEAM_ID,
      shared_with_team_id: null,
      filters: {},
      layout: 'list',
      display: null,
      created_at: EARLIER,
      updated_at: EARLIER,
      ...overrides,
    });
    const project = (projectId: string, teamId: string): SyncRow<'project'> => ({
      id: projectId,
      workspace_id: WORKSPACE,
      team_id: teamId,
      name: 'Web',
      prefix: 'WEB',
      access: 'public',
      archived_at: null,
      description: '',
      icon: null,
      color: null,
      status: 'backlog',
      priority: 'none',
      lead_id: null,
      start_date: null,
      target_date: null,
      created_at: EARLIER,
      updated_at: EARLIER,
    });
    const share = (target: ReturnType<typeof mapView>, team: string | null, savedViewId = id('5b')) =>
      run(target, 'saved_view.set_sharing', { saved_view_id: savedViewId, team_id: team });

    it('shares the view of a team with its team and makes it personal again', () => {
      const target = mapView({ saved_view: [view()] });
      share(target, TEAM_ID);
      expect(target.get('saved_view', id('5b'))).toMatchObject({ shared_with_team_id: TEAM_ID, updated_at: AT });
      share(target, null);
      expect(target.get('saved_view', id('5b'))).toMatchObject({ shared_with_team_id: null });
    });

    it('shares the view of a project with the team of the project, and refuses another team', () => {
      const own = view({ id: id('5c'), scope: 'project', project_id: WEB, team_id: null });
      const target = mapView({ saved_view: [own], project: [project(WEB, TEAM_ID)] });
      share(target, id('b2'), own.id);
      expect(target.get('saved_view', own.id)?.shared_with_team_id).toBeNull();
      share(target, TEAM_ID, own.id);
      expect(target.get('saved_view', own.id)?.shared_with_team_id).toBe(TEAM_ID);
    });

    it('leaves My issues, and a view of a project the copy does not hold, alone', () => {
      const mine = view({ id: id('5d'), scope: 'my_issues', team_id: null });
      const elsewhere = view({ id: id('5e'), scope: 'project', project_id: WEB, team_id: null });
      const target = mapView({ saved_view: [mine, elsewhere] });
      share(target, TEAM_ID, mine.id);
      share(target, TEAM_ID, elsewhere.id);
      expect(target.get('saved_view', mine.id)?.shared_with_team_id).toBeNull();
      expect(target.get('saved_view', elsewhere.id)?.shared_with_team_id).toBeNull();
    });

    it('changes only the views of the person: somebody else’s shared view is left as it is', () => {
      const theirs = view({ id: id('5f'), user_id: id('a2'), shared_with_team_id: TEAM_ID });
      const target = mapView({ saved_view: [theirs] });
      share(target, null, theirs.id);
      run(target, 'saved_view.update', { saved_view_id: theirs.id, name: 'Mine now' });
      run(target, 'saved_view.delete', { saved_view_id: theirs.id });
      expect(target.get('saved_view', theirs.id)).toEqual(theirs);
    });

    it('a new view is personal', () => {
      const target = mapView();
      run(target, 'saved_view.create', {
        id: id('5a'),
        name: 'New',
        scope: 'team',
        team_id: TEAM_ID,
        filters: {},
        layout: 'list',
      });
      expect(target.get('saved_view', id('5a'))?.shared_with_team_id).toBeNull();
    });
  });
});

describe('relation mutators', () => {
  const OTHER = id('d2');
  const LATER = id('d3');
  const relation = (overrides: Partial<SyncRow<'issue_relation'>> = {}): SyncRow<'issue_relation'> => ({
    id: id('e1'),
    workspace_id: WORKSPACE,
    issue_id: ISSUE,
    related_issue_id: OTHER,
    type: 'blocks',
    created_by: ANA,
    created_at: EARLIER,
    ...overrides,
  });
  const both = () => mapView({ issue: [issue(), issue({ id: OTHER, number: 2 })] });

  it('adds the relation in the direction given, as the mutation id, by the person, at the time of the mutation', () => {
    const view = both();
    run(view, 'issue_relation.add', { issue_id: ISSUE, related_issue_id: OTHER, type: 'blocks' });
    expect(view.all('issue_relation')).toEqual([
      {
        id: optimisticIssueRelationId(MUTATION),
        workspace_id: WORKSPACE,
        issue_id: ISSUE,
        related_issue_id: OTHER,
        type: 'blocks',
        created_by: ANA,
        created_at: AT,
      },
    ]);
    expect(optimisticIssueRelationId(MUTATION)).toBe(MUTATION);
  });

  it('stores `related` in id order, so both ways of naming the pair are one row', () => {
    const view = both();
    run(view, 'issue_relation.add', { issue_id: OTHER, related_issue_id: ISSUE, type: 'related' });
    expect(view.all('issue_relation')).toMatchObject([{ issue_id: ISSUE, related_issue_id: OTHER, type: 'related' }]);
    // The other way round, with a row already there: nothing is added.
    const held = mapView({
      issue: [issue(), issue({ id: OTHER, number: 2 })],
      issue_relation: [relation({ type: 'related' })],
    });
    run(held, 'issue_relation.add', { issue_id: OTHER, related_issue_id: ISSUE, type: 'related' });
    expect(held.all('issue_relation')).toEqual([relation({ type: 'related' })]);
  });

  it('keeps the two directions of blocks apart, and adds nothing that is there already', () => {
    const view = mapView({ issue: [issue(), issue({ id: OTHER, number: 2 })], issue_relation: [relation()] });
    run(view, 'issue_relation.add', { issue_id: ISSUE, related_issue_id: OTHER, type: 'blocks' });
    expect(view.all('issue_relation')).toEqual([relation()]);
    run(view, 'issue_relation.add', { issue_id: OTHER, related_issue_id: ISSUE, type: 'blocks' });
    expect(view.all('issue_relation')).toHaveLength(2);
  });

  it('skips an issue the view does not hold, on either side: the server answers not_found', () => {
    const view = mapView({ issue: [issue()] });
    run(view, 'issue_relation.add', { issue_id: ISSUE, related_issue_id: LATER, type: 'blocks' });
    run(view, 'issue_relation.add', { issue_id: LATER, related_issue_id: ISSUE, type: 'blocks' });
    expect(view.all('issue_relation')).toEqual([]);
  });

  it('removes the row by its pair and type, either way round for `related`, and nothing else', () => {
    const view = mapView({
      issue: [issue(), issue({ id: OTHER, number: 2 })],
      issue_relation: [
        relation(),
        relation({ id: id('e2'), type: 'related' }),
        relation({ id: id('e3'), type: 'duplicate_of' }),
      ],
    });
    run(view, 'issue_relation.remove', { issue_id: OTHER, related_issue_id: ISSUE, type: 'related' });
    expect(view.all('issue_relation').map((row) => row.id)).toEqual([id('e1'), id('e3')]);
    // The other direction of blocks is another relation: nothing to remove.
    run(view, 'issue_relation.remove', { issue_id: OTHER, related_issue_id: ISSUE, type: 'blocks' });
    expect(view.all('issue_relation')).toHaveLength(2);
    run(view, 'issue_relation.remove', { issue_id: ISSUE, related_issue_id: OTHER, type: 'blocks' });
    expect(view.all('issue_relation').map((row) => row.id)).toEqual([id('e3')]);
  });
});

describe('notification mutators', () => {
  const BEN = id('a2');
  const NOTE = id('f1');
  const note = (overrides: Partial<SyncRow<'notification'>> = {}): SyncRow<'notification'> => ({
    id: NOTE,
    workspace_id: WORKSPACE,
    user_id: ANA,
    issue_id: ISSUE,
    type: 'assigned',
    actor_id: BEN,
    comment_id: null,
    data: {},
    read_at: null,
    snoozed_until: null,
    archived_at: null,
    created_at: EARLIER,
    ...overrides,
  });
  const subscription = (overrides: Partial<SyncRow<'issue_subscription'>> = {}): SyncRow<'issue_subscription'> => ({
    id: id('f2'),
    user_id: ANA,
    issue_id: ISSUE,
    subscribed: true,
    created_at: EARLIER,
    ...overrides,
  });

  it('marks one notification read and unread, and the same value again is a no-op', () => {
    const view = mapView({ notification: [note()] });
    run(view, 'notification.mark_read', { notification_id: NOTE });
    expect(view.get('notification', NOTE)?.read_at).toBe(AT);
    const read = view.get('notification', NOTE);
    run(view, 'notification.mark_read', { notification_id: NOTE });
    expect(view.get('notification', NOTE)).toBe(read);
    run(view, 'notification.mark_unread', { notification_id: NOTE });
    expect(view.get('notification', NOTE)?.read_at).toBeNull();
    const unread = view.get('notification', NOTE);
    run(view, 'notification.mark_unread', { notification_id: NOTE });
    expect(view.get('notification', NOTE)).toBe(unread);
  });

  it('touches only the notifications of the person, and skips one the view does not hold', () => {
    const view = mapView({ notification: [note({ user_id: BEN })] });
    run(view, 'notification.mark_read', { notification_id: NOTE });
    run(view, 'notification.mark_read', { notification_id: id('f9') });
    run(view, 'notification.mark_all_read', {});
    expect(view.all('notification')).toEqual([note({ user_id: BEN })]);
  });

  it('marks every unread notification of the person as read at once, and keeps the time of the ones read before', () => {
    const view = mapView({
      notification: [note(), note({ id: id('f3'), read_at: EARLIER }), note({ id: id('f4'), user_id: BEN })],
    });
    run(view, 'notification.mark_all_read', {});
    expect(view.all('notification').map((row) => row.read_at)).toEqual([AT, EARLIER, null]);
  });

  it('leaves the unread ones of a type whose in-app switch is off, as the server does (#491), but a named one is always read', () => {
    const preference = (type: 'assigned' | 'commented', in_app: boolean, user_id = ANA) => ({
      id: id(type === 'assigned' ? 'b1' : 'b2'),
      workspace_id: WORKSPACE,
      user_id,
      type,
      in_app,
      email: true,
    });
    const view = mapView({
      notification: [
        note({ id: id('f3'), type: 'assigned' }),
        note({ id: id('f4'), type: 'commented' }),
        note({ id: id('f5'), type: 'status_changed' }),
      ],
      // Her own switch for assigned is off; the one of Ben for commented is off too and is not hers.
      notification_preference: [preference('assigned', false), preference('commented', false, BEN)],
    });
    run(view, 'notification.mark_all_read', {});
    expect(view.all('notification').map((row) => [row.type, row.read_at !== null])).toEqual([
      ['assigned', false],
      ['commented', true],
      ['status_changed', true],
    ]);

    // One notification of a hidden type marked by its id (e.g. from the API) is marked.
    run(view, 'notification.mark_read', { notification_id: id('f3') });
    expect(view.all('notification').find((row) => row.id === id('f3'))?.read_at).toBe(AT);
  });

  it('archives a notification, read and awake, and takes it back read or, marked unread, back into the Inbox', () => {
    const view = mapView({ notification: [note({ snoozed_until: '2099-01-01T00:00:00.000Z' })] });
    run(view, 'notification.set_archived', { notification_id: NOTE, archived: true });
    expect(view.get('notification', NOTE)).toMatchObject({ archived_at: AT, read_at: AT, snoozed_until: null });
    run(view, 'notification.set_archived', { notification_id: NOTE, archived: false });
    expect(view.get('notification', NOTE)).toMatchObject({ archived_at: null, read_at: AT });

    run(view, 'notification.set_archived', { notification_id: NOTE, archived: true });
    run(view, 'notification.mark_unread', { notification_id: NOTE });
    expect(view.get('notification', NOTE)).toMatchObject({ archived_at: null, read_at: null });
  });

  it('archives all the Inbox shows, or the read ones only, and "delete all" leaves the archive', () => {
    const view = mapView({ notification: [note(), note({ id: id('f3'), read_at: EARLIER })] });
    run(view, 'notification.archive_all', { read_only: true, before: AT });
    expect(view.all('notification').map((row) => row.archived_at)).toEqual([null, AT]);
    run(view, 'notification.delete_all', { read_only: false, before: AT });
    expect(view.all('notification').map((row) => row.id)).toEqual([id('f3')]);
  });

  it('subscribes and unsubscribes as a row of the person, with the mutation id, and flips an existing one', () => {
    const view = mapView({ issue: [issue()] });
    run(view, 'issue.unsubscribe', { issue_id: ISSUE });
    expect(view.all('issue_subscription')).toEqual([
      subscription({ id: optimisticNotificationSettingId(MUTATION), subscribed: false, created_at: AT }),
    ]);
    const flipped = mapView({ issue: [issue()], issue_subscription: [subscription({ subscribed: false })] });
    run(flipped, 'issue.subscribe', { issue_id: ISSUE });
    expect(flipped.all('issue_subscription')).toEqual([subscription()]);
    const same = flipped.get('issue_subscription', id('f2'));
    run(flipped, 'issue.subscribe', { issue_id: ISSUE });
    expect(flipped.get('issue_subscription', id('f2'))).toBe(same);
  });

  it('skips an issue the view does not hold', () => {
    const view = mapView();
    run(view, 'issue.subscribe', { issue_id: ISSUE });
    expect(view.all('issue_subscription')).toEqual([]);
  });

  it('sets a switch from the defaults when there is no row, and changes one of two when there is', () => {
    const view = mapView();
    run(view, 'notification_preference.set', { type: 'commented', email: true });
    expect(view.all('notification_preference')).toEqual([
      {
        id: optimisticNotificationSettingId(MUTATION),
        workspace_id: WORKSPACE,
        user_id: ANA,
        type: 'commented',
        in_app: true,
        email: true,
      },
    ]);
    run(view, 'notification_preference.set', { type: 'commented', in_app: false });
    expect(view.all('notification_preference')).toMatchObject([{ in_app: false, email: true }]);
    const row = view.all('notification_preference')[0];
    run(view, 'notification_preference.set', { type: 'commented', in_app: false, email: true });
    expect(view.all('notification_preference')[0]).toBe(row);
  });

  it('leaves the row of another type, and the row of another person, alone', () => {
    const own = (
      type: SyncRow<'notification_preference'>['type'],
      userId = ANA,
    ): SyncRow<'notification_preference'> => ({
      id: id(type === 'mentioned' ? 'f5' : 'f6'),
      workspace_id: WORKSPACE,
      user_id: userId,
      type,
      in_app: true,
      email: true,
    });
    const view = mapView({ notification_preference: [own('mentioned'), own('commented', BEN)] });
    run(view, 'notification_preference.set', { type: 'commented', email: false });
    expect(view.all('notification_preference')).toHaveLength(3);
    expect(view.get('notification_preference', id('f5'))).toEqual(own('mentioned'));
    expect(view.get('notification_preference', id('f6'))).toEqual(own('commented', BEN));
  });

  it('sets a group collapse row from nothing, flips an existing one, and takes the same value as a no-op (#449)', () => {
    const view = mapView();
    run(view, 'preference.set_group_collapsed', { status: 'backlog', collapsed: true });
    expect(view.all('group_collapse')).toEqual([
      {
        id: optimisticGroupCollapseId(MUTATION),
        workspace_id: WORKSPACE,
        user_id: ANA,
        status: 'backlog',
        collapsed: true,
      },
    ]);
    const row = view.all('group_collapse')[0];
    run(view, 'preference.set_group_collapsed', { status: 'backlog', collapsed: true });
    expect(view.all('group_collapse')[0]).toBe(row);
    run(view, 'preference.set_group_collapsed', { status: 'backlog', collapsed: false });
    expect(view.all('group_collapse')).toMatchObject([{ id: optimisticGroupCollapseId(MUTATION), collapsed: false }]);
  });

  it('leaves the row of another status, and the row of another person, alone (#449)', () => {
    const own = (status: SyncRow<'group_collapse'>['status'], userId = ANA): SyncRow<'group_collapse'> => ({
      id: id(userId === ANA ? 'f7' : 'f8'),
      workspace_id: WORKSPACE,
      user_id: userId,
      status,
      collapsed: true,
    });
    const view = mapView({ group_collapse: [own('todo'), own('backlog', BEN)] });
    run(view, 'preference.set_group_collapsed', { status: 'backlog', collapsed: false });
    expect(view.all('group_collapse')).toHaveLength(3);
    expect(view.get('group_collapse', id('f7'))).toEqual(own('todo'));
    expect(view.get('group_collapse', id('f8'))).toEqual(own('backlog', BEN));
  });
});
