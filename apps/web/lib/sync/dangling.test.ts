import { describe, expect, it } from 'vitest';
import { anchorsOf, createdIds, findDangling } from './dangling';

const ISSUE = 'issue-1';
const NEW_ISSUE = 'issue-new';
const PROJECT = 'project-1';

type Entry = { id: string; name: string; args: Record<string, unknown>; applied?: boolean };
const entry = (id: string, name: string, args: Record<string, unknown>, applied = false): Entry => ({
  id,
  name,
  args,
  applied,
});

describe('the dangling rule', () => {
  it('anchors on the rows an entry names, not on the IDs it creates, labels or users', () => {
    expect(
      anchorsOf(entry('m', 'issue.create', { id: NEW_ISSUE, project_id: PROJECT, parent_id: null, assignee_id: 'u' })),
    ).toEqual([{ entity: 'project', id: PROJECT }]);
    expect(anchorsOf(entry('m', 'issue.set_parent', { issue_id: ISSUE, parent_id: 'p' }))).toEqual([
      { entity: 'issue', id: ISSUE },
      { entity: 'issue', id: 'p' },
    ]);
    expect(anchorsOf(entry('m', 'issue.set_cycle', { issue_id: ISSUE, cycle_id: 'c' }))).toEqual([
      { entity: 'issue', id: ISSUE },
      { entity: 'cycle', id: 'c' },
    ]);
    expect(anchorsOf(entry('m', 'issue.set_cycle', { issue_id: ISSUE, cycle_id: null }))).toEqual([
      { entity: 'issue', id: ISSUE },
    ]);
    expect(anchorsOf(entry('m', 'issue.add_label', { issue_id: ISSUE, label_id: 'l' }))).toEqual([
      { entity: 'issue', id: ISSUE },
    ]);
    expect(anchorsOf(entry('m', 'comment.edit', { comment_id: 'c', body: 'x' }))).toEqual([
      { entity: 'comment', id: 'c' },
    ]);
    // A view of a lost project simply matches nothing.
    expect(anchorsOf(entry('m', 'saved_view.create', { id: 'v', scope: 'project', project_id: PROJECT }))).toEqual([]);
  });

  it('anchors marking a duplicate on both issues (#708)', () => {
    expect(anchorsOf(entry('m', 'issue.mark_duplicate', { issue_id: ISSUE, duplicate_of_id: NEW_ISSUE }))).toEqual([
      { entity: 'issue', id: ISSUE },
      { entity: 'issue', id: NEW_ISSUE },
    ]);
  });

  it('anchors a snooze on its notification, and a delete on nothing: another device may have deleted it', () => {
    expect(anchorsOf(entry('m', 'notification.snooze', { notification_id: 'n', until: null }))).toEqual([
      { entity: 'notification', id: 'n' },
    ]);
    expect(anchorsOf(entry('m', 'notification.delete', { notification_id: 'n' }))).toEqual([]);
  });

  it('does not take the group of a label for a parent issue', () => {
    expect(anchorsOf(entry('m', 'label.create', { id: 'l', name: 'Bug', parent_id: 'group' }))).toEqual([]);
    expect(anchorsOf(entry('m', 'label.update', { label_id: 'l', parent_id: 'group' }))).toEqual([]);
  });

  it('keeps a new issue whose milestone is gone: the server makes it without one (#775)', () => {
    const create = entry('1', 'issue.create', { id: NEW_ISSUE, project_id: PROJECT, milestone_id: 'gone' });
    expect(findDangling([create], (anchor) => anchor.id === PROJECT)).toEqual([]);
    expect(anchorsOf(entry('m', 'issue.set_milestone', { issue_id: ISSUE, milestone_id: 'ms' }))).toEqual([
      { entity: 'issue', id: ISSUE },
      { entity: 'milestone', id: 'ms' },
    ]);
  });

  it('collects what an entry creates, the default project of a team included', () => {
    expect(createdIds(entry('m', 'team.create', { id: 't', default_project: { id: 'dp', prefix: 'X' } }))).toEqual([
      't',
      'dp',
    ]);
    expect(createdIds(entry('m', 'issue.set_title', { issue_id: ISSUE, title: 'x' }))).toEqual([]);
  });

  it('drops entries whose anchor is gone, and keeps those whose anchor an earlier entry creates', () => {
    const queue = [
      entry('1', 'issue.create', { id: NEW_ISSUE, project_id: PROJECT }),
      entry('2', 'comment.create', { id: 'c', issue_id: NEW_ISSUE, body: 'x' }),
      entry('3', 'issue.set_status', { issue_id: 'purged', status: 'done' }),
      entry('4', 'comment.edit', { comment_id: 'c', body: 'y' }),
    ];
    const exists = ({ id }: { id: string }) => id === PROJECT;
    expect(findDangling(queue, exists).map((e) => e.id)).toEqual(['3']);
  });

  it('drops dependants of a create that left the queue, in order, and tells which anchor each lost', () => {
    // The create was rejected: its comment and an edit of that comment lose their anchors.
    const queue = [
      entry('2', 'comment.create', { id: 'c', issue_id: NEW_ISSUE, body: 'x' }),
      entry('3', 'comment.edit', { comment_id: 'c', body: 'y' }),
    ];
    const lost: string[] = [];
    const dangling = findDangling(
      queue,
      () => false,
      () => false,
      (e, anchor) => lost.push(`${e.id}:${anchor.entity}`),
    );
    expect(dangling.map((e) => e.id)).toEqual(['2', '3']);
    expect(lost).toEqual(['2:issue', '3:comment']);
  });

  it('reads the parent of a team as a team, not as an issue', () => {
    const queue = [
      entry('1', 'team.create', { id: 't', parent_id: 'parent', default_project: { id: 'dp', prefix: 'X' } }),
      entry('2', 'team.set_parent', { team_id: 't', parent_id: 'parent' }),
    ];
    const lost: string[] = [];
    const exists = ({ entity, id }: { entity: string; id: string }) => entity === 'team' && id === 'parent';
    expect(findDangling(queue, exists)).toEqual([]);
    findDangling(
      queue,
      () => false,
      () => false,
      (e, anchor) => lost.push(`${e.id}:${anchor.entity}`),
    );
    expect(lost).toEqual(['1:team', '2:team']);
  });

  it('never drops kept (applied) entries, but counts what they create', () => {
    const queue = [
      entry('1', 'issue.create', { id: NEW_ISSUE, project_id: 'gone' }, true),
      entry('2', 'issue.set_title', { issue_id: NEW_ISSUE, title: 'x' }),
    ];
    const dangling = findDangling(
      queue,
      () => false,
      (e) => e.applied === true,
    );
    expect(dangling).toEqual([]);
  });
});
