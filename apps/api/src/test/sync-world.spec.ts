import { type SyncEntity, type SyncRow, syncEntities } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import {
  type ChangesResponse,
  checkActivity,
  checkPullResponse,
  checkRules,
  diffCopies,
  expectedCopy,
  LocalCopy,
  NumberLedger,
  visibleProjectIds,
  visibleTeamIds,
  type World,
} from './sync-world.js';

// The checkers of the property-based sync tests must be able to fail: a checker that passes on a leak, a stale copy,
// a reused number or a change without Activity would let `sync-properties.spec.ts` hold over nothing. These tests feed
// each one a small hand-made world with exactly that fault, and the matching world without it.

const W = 'w';
const rows = (): World['rows'] => Object.fromEntries(syncEntities.map((entity) => [entity, []])) as never;
const row = <E extends SyncEntity>(_entity: E, value: Partial<SyncRow<E>> & { id: string }) => value as SyncRow<E>;

/**
 * Two owners (`root`, `boss`), a team with `ana` (in it) and `ben` (in it), `cy` (in no team), `gone` (removed). The
 * team has a public project `pub` and a private one `priv` that only `ana` is in. One issue in each.
 */
function world(): World {
  const r = rows();
  r.workspace.push(row('workspace', { id: W }));
  for (const [id, role, removed] of [
    ['root', 'owner', null],
    ['boss', 'owner', null],
    ['ana', 'member', null],
    ['ben', 'member', null],
    ['cy', 'member', null],
    ['gone', 'member', '2026-01-01T00:00:00.000Z'],
  ] as const) {
    r.user.push(row('user', { id }));
    r.workspace_member.push(
      row('workspace_member', { id: `wm-${id}`, workspace_id: W, user_id: id, role, removed_at: removed }),
    );
  }
  r.team.push(row('team', { id: 't', workspace_id: W, name: 'Web', default_project_id: 'pub' }));
  for (const userId of ['ana', 'ben'])
    r.team_member.push(row('team_member', { id: `tm-${userId}`, team_id: 't', user_id: userId }));
  r.project.push(row('project', { id: 'pub', workspace_id: W, team_id: 't', access: 'public', archived_at: null }));
  r.project.push(row('project', { id: 'priv', workspace_id: W, team_id: 't', access: 'private', archived_at: null }));
  r.project_member.push(row('project_member', { id: 'pm-ana', project_id: 'priv', user_id: 'ana' }));
  for (const [id, project] of [
    ['i-pub', 'pub'],
    ['i-priv', 'priv'],
  ] as const) {
    r.issue.push(
      row('issue', {
        id,
        project_id: project,
        number: 1,
        assignee_id: null,
        parent_id: null,
        title: id,
        description_version: 0,
      }),
    );
    r.issue_alias.push(row('issue_alias', { id: `a-${id}`, issue_id: id, project_id: project, number: 1 }));
    r.activity_event.push(
      row('activity_event', { id: `e-${id}`, issue_id: id, actor_id: 'root', kind: 'issue_created', comment_id: null }),
    );
  }
  return {
    rows: r,
    nextIssueNumber: new Map([
      ['pub', 2],
      ['priv', 2],
    ]),
    lastSeq: 7,
    deletedIssueIds: new Set(),
    goneDocumentRowIds: new Set(),
  };
}

const idsOf = (copy: ReturnType<typeof expectedCopy>, entity: SyncEntity) =>
  [...(copy.get(entity)?.keys() ?? [])].sort();

describe('the oracle of what a person may see', () => {
  it('follows the permission rule', () => {
    const w = world();
    expect([...visibleProjectIds(w, W, 'root')].sort()).toEqual(['priv', 'pub']);
    expect([...visibleProjectIds(w, W, 'ana')].sort()).toEqual(['priv', 'pub']);
    expect([...visibleProjectIds(w, W, 'ben')]).toEqual(['pub']);
    expect([...visibleProjectIds(w, W, 'cy')]).toEqual([]);
    expect([...visibleProjectIds(w, W, 'gone')]).toEqual([]);
    expect([...visibleTeamIds(w, W, 'ben')]).toEqual(['t']);
    expect([...visibleTeamIds(w, W, 'cy')]).toEqual([]);
  });

  it('keeps a deleted issue and what is under it out of every copy', () => {
    const w = { ...world(), deletedIssueIds: new Set(['i-pub']) };
    expect(idsOf(expectedCopy(w, W, 'root'), 'issue')).toEqual(['i-priv']);
    expect(idsOf(expectedCopy(w, W, 'root'), 'activity_event')).toEqual(['e-i-priv']);
    expect(idsOf(expectedCopy(w, W, 'root'), 'issue_alias')).toEqual(['a-i-priv']);
  });

  it("keeps private rows, a stranger's markers and a removed person's everything out of a copy", () => {
    const w = world();
    w.rows.assignment_marker.push(row('assignment_marker', { id: 'm-ana', issue_id: 'i-priv', user_id: 'ana' }));
    w.rows.saved_view.push(row('saved_view', { id: 'v-ana', user_id: 'ana', workspace_id: W }));
    expect(idsOf(expectedCopy(w, W, 'ben'), 'issue')).toEqual(['i-pub']);
    expect(idsOf(expectedCopy(w, W, 'ana'), 'issue')).toEqual(['i-priv', 'i-pub']);
    expect(idsOf(expectedCopy(w, W, 'ana'), 'assignment_marker')).toEqual(['m-ana']);
    expect(idsOf(expectedCopy(w, W, 'root'), 'assignment_marker')).toEqual([]);
    expect(idsOf(expectedCopy(w, W, 'ben'), 'saved_view')).toEqual([]);
    expect(idsOf(expectedCopy(w, W, 'gone'), 'workspace')).toEqual([]);
  });

  it('gives an old ID of a moved issue only to someone who sees both projects', () => {
    const w = world();
    w.rows.issue_alias.push(row('issue_alias', { id: 'a-old', issue_id: 'i-pub', project_id: 'priv', number: 5 }));
    expect(idsOf(expectedCopy(w, W, 'ana'), 'issue_alias')).toContain('a-old');
    expect(idsOf(expectedCopy(w, W, 'ben'), 'issue_alias')).not.toContain('a-old');
  });
});

describe('checkPullResponse (invariant 1)', () => {
  const answer = (changes: ChangesResponse['changes'], overrides: Partial<ChangesResponse> = {}): ChangesResponse => ({
    type: 'changes',
    cursor: '7',
    purge: { teams: [], projects: [] },
    bootstrap: { workspace: false, teams: [], projects: [] },
    changes,
    ...overrides,
  });
  const request = (held: { teams: string[]; projects: string[] }, cursor: string | null = '3') =>
    ({ protocol_version: 1, workspace_id: W, cursor, held }) as never;
  const upsert = (entity: SyncEntity, value: Record<string, unknown> & { id: string }) =>
    ({ entity, id: value.id, op: 'upsert', row: value }) as ChangesResponse['changes'][number];

  it('accepts what the person may have', () => {
    const w = world();
    const held = { teams: ['t'], projects: ['pub'] };
    const response = answer([upsert('issue', { id: 'i-pub', project_id: 'pub' })]);
    expect(checkPullResponse(w, W, 'ben', request(held), response)).toEqual([]);
  });

  it('flags a private issue, a comment under it and a marker of someone else', () => {
    const w = world();
    w.rows.comment.push(row('comment', { id: 'c1', issue_id: 'i-priv' }));
    const held = { teams: ['t'], projects: ['pub'] };
    const response = answer([
      upsert('issue', { id: 'i-priv', project_id: 'priv' }),
      upsert('comment', { id: 'c1', issue_id: 'i-priv' }),
      upsert('assignment_marker', { id: 'm', issue_id: 'i-pub', user_id: 'ana' }),
    ]);
    const problems = checkPullResponse(w, W, 'ben', request(held), response);
    expect(problems.filter((problem) => problem.startsWith('LEAK'))).toHaveLength(3);
  });

  it('flags a purge that is missing, a bootstrap that is missing, a repeated row and the wrong cursor', () => {
    const w = world();
    const held = { teams: ['t'], projects: ['pub', 'priv'] };
    const twice = upsert('issue', { id: 'i-pub', project_id: 'pub' });
    const problems = checkPullResponse(w, W, 'ben', request(held), answer([twice, twice], { cursor: '6' }));
    expect(problems.join('\n')).toContain('purge.projects is [], expected ["priv"]');
    expect(problems.join('\n')).toContain('i-pub is sent twice');
    expect(problems.join('\n')).toContain('cursor is 6');
    const missing = checkPullResponse(w, W, 'ana', request({ teams: ['t'], projects: ['pub'] }), answer([]));
    expect(missing.join('\n')).toContain('bootstrap.projects is [], expected ["priv"]');
  });
});

describe('the local copy and its comparison (invariant 2)', () => {
  it('purges a project with its issues and the references that name it, then applies the changes', () => {
    const copy = new LocalCopy();
    const w = world();
    // The copy holds what ana may see.
    const first = expectedCopy(w, W, 'ana');
    for (const [entity, table] of first) for (const [id, value] of table) copy.rows.get(entity)?.set(id, value);
    copy.held = { teams: new Set(['t']), projects: new Set(['pub', 'priv']) };
    copy.rows
      .get('issue_alias')
      ?.set('a-old', row('issue_alias', { id: 'a-old', issue_id: 'i-pub', project_id: 'priv', number: 5 }));
    copy.apply({
      type: 'changes',
      cursor: '8',
      purge: { teams: [], projects: ['priv'] },
      bootstrap: { workspace: false, teams: [], projects: [] },
      changes: [],
    });
    expect([...(copy.rows.get('issue')?.keys() ?? [])]).toEqual(['i-pub']);
    expect([...(copy.rows.get('issue_alias')?.keys() ?? [])]).toEqual(['a-i-pub']);
    expect([...(copy.rows.get('activity_event')?.keys() ?? [])]).toEqual(['e-i-pub']);
    expect([...copy.held.projects]).toEqual(['pub']);
    expect(copy.cursor).toBe('8');
    // A delete of an issue takes what is under it.
    copy.apply({
      type: 'changes',
      cursor: '9',
      purge: { teams: [], projects: [] },
      bootstrap: { workspace: false, teams: [], projects: [] },
      changes: [{ entity: 'issue', id: 'i-pub', op: 'delete' }],
    });
    expect([...(copy.rows.get('issue_alias')?.keys() ?? [])]).toEqual([]);
    expect([...(copy.rows.get('activity_event')?.keys() ?? [])]).toEqual([]);
  });

  it('names what is missing, extra and different', () => {
    const w = world();
    const expected = expectedCopy(w, W, 'ben');
    const actual = expectedCopy(w, W, 'ben');
    expect(diffCopies(expected, actual)).toEqual([]);
    actual.get('issue')?.delete('i-pub');
    actual.get('issue')?.set('i-priv', { id: 'i-priv' });
    actual.get('team')?.set('t', { ...(actual.get('team')?.get('t') ?? {}), id: 't', name: 'stale' });
    const problems = diffCopies(expected, actual).join('\n');
    expect(problems).toContain('missing issue i-pub');
    expect(problems).toContain('extra issue i-priv');
    expect(problems).toContain('team t differs in name');
  });
});

describe('NumberLedger (invariant 4)', () => {
  it('accepts growth and flags a reused, removed or taken-back number', () => {
    const w = world();
    const ledger = new NumberLedger();
    expect(ledger.check(w)).toEqual([]);
    const later = world();
    later.rows.issue.push(row('issue', { id: 'i2', project_id: 'pub', number: 2 }));
    later.rows.issue_alias.push(row('issue_alias', { id: 'a2', issue_id: 'i2', project_id: 'pub', number: 2 }));
    expect(
      ledger.check({
        ...later,
        nextIssueNumber: new Map([
          ['pub', 3],
          ['priv', 2],
        ]),
      }),
    ).toEqual([]);

    const reused = world();
    const alias = reused.rows.issue_alias.find((candidate) => candidate.id === 'a-i-pub');
    if (!alias) throw new Error('fixture');
    alias.issue_id = 'someone-else';
    expect(ledger.check(reused).join('\n')).toContain('a number was reused');
    expect(
      new NumberLedger().check(Object.assign(world(), { nextIssueNumber: new Map([['pub', 1]]) })).join('\n'),
    ).toContain('counter is 1, but number 1 was given');
    const gone = world();
    gone.rows.issue_alias.length = 0;
    expect(ledger.check(gone).join('\n')).toContain('is gone from issue_alias');
  });
});

describe('checkActivity (invariant 5)', () => {
  it('wants an entry of the right kind by the pusher for every change', () => {
    const before = world();
    const after = world();
    const issue = after.rows.issue.find((candidate) => candidate.id === 'i-pub');
    if (!issue) throw new Error('fixture');
    issue.status = 'done';
    expect(checkActivity(before, after, ['ana']).join('\n')).toContain('no status_changed Activity entry');

    after.rows.activity_event.push(
      row('activity_event', { id: 'e2', issue_id: 'i-pub', actor_id: 'ben', kind: 'status_changed', comment_id: null }),
    );
    expect(checkActivity(before, after, ['ana']).join('\n')).toContain('not by a pusher');
    expect(checkActivity(before, after, ['ben'])).toEqual([]);
  });

  it('wants comment entries with their comment_id and label entries with their label', () => {
    const before = world();
    const after = world();
    after.rows.comment.push(row('comment', { id: 'c1', issue_id: 'i-pub' }));
    after.rows.issue_label.push(row('issue_label', { id: 'l1', issue_id: 'i-pub', label_id: 'bug' }));
    const problems = checkActivity(before, after, ['ana']).join('\n');
    expect(problems).toContain('comment c1 created');
    expect(problems).toContain('label bug added');
    after.rows.activity_event.push(
      row('activity_event', {
        id: 'e3',
        issue_id: 'i-pub',
        actor_id: 'ana',
        kind: 'comment_created',
        comment_id: 'c1',
      }),
      row('activity_event', {
        id: 'e4',
        issue_id: 'i-pub',
        actor_id: 'ana',
        kind: 'label_added',
        comment_id: null,
        data: { label_id: 'bug' },
      }),
    );
    expect(checkActivity(before, after, ['ana'])).toEqual([]);
  });
});

describe('checkRules', () => {
  it('accepts the fixture', () => {
    expect(checkRules(world(), W)).toEqual([]);
  });

  it('flags a workspace without an owner and an assignee who cannot see the project', () => {
    const w = world();
    for (const member of w.rows.workspace_member)
      if (member.role === 'owner') member.removed_at = '2026-01-01T00:00:00.000Z';
    expect(checkRules(w, W).join('\n')).toContain('no current owner');
    const assigned = world();
    const issue = assigned.rows.issue.find((candidate) => candidate.id === 'i-priv');
    if (!issue) throw new Error('fixture');
    issue.assignee_id = 'ben';
    assigned.rows.assignment_marker.push(row('assignment_marker', { id: 'm', issue_id: 'i-priv', user_id: 'ben' }));
    expect(checkRules(assigned, W).join('\n')).toContain('cannot see its project (D9)');
  });

  it('flags a second level of sub-issues, unless the lowest is in the trash', () => {
    const w = world();
    const issue = (id: string, parent_id: string | null) =>
      row('issue', { id, project_id: 'pub', number: 2, assignee_id: null, parent_id });
    w.rows.issue.push(issue('i-middle', 'i-pub'), issue('i-low', 'i-middle'));
    expect(checkRules(w, W).join('\n')).toContain('issue i-low: its parent is a sub-issue');
    expect(checkRules({ ...w, deletedIssueIds: new Set(['i-low']) }, W).join('\n')).not.toContain('sub-issue');
  });
});
