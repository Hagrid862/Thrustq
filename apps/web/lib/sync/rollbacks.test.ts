import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Rollback, rollbackNotices, showRollbackNotices } from './rollbacks';

const web42 = { id: 'i42', key: 'WEB-42' };
const web7 = { id: 'i7', key: 'WEB-7' };

const rejected = (code: Extract<Rollback['reason'], { kind: 'rejected' }>['code'], issue = web42): Rollback => ({
  mutationId: `m-${code}-${issue?.id}`,
  name: 'issue.set_status',
  args: {},
  reason: { kind: 'rejected', code },
  issue,
});

describe('rollback notices', () => {
  afterEach(() => vi.restoreAllMocks());

  it('says what happened per code, naming the issue', () => {
    expect(rollbackNotices([rejected('not_found')])).toEqual(['Couldn’t save WEB-42: you no longer have access.']);
    expect(rollbackNotices([rejected('forbidden')])).toEqual(['Couldn’t save WEB-42: you can’t change this.']);
    expect(rollbackNotices([rejected('archived')])).toEqual(['Couldn’t save WEB-42: this project is archived.']);
    expect(rollbackNotices([rejected('comment_deleted')])).toEqual(['Couldn’t save WEB-42: this comment was deleted.']);
    expect(rollbackNotices([rejected('invalid_cycle')])).toEqual([
      'Couldn’t save WEB-42: that cycle belongs to another team.',
    ]);
    expect(rollbackNotices([rejected('id_conflict')])).toEqual(['Couldn’t save WEB-42.']);
  });

  it('raises exactly one notice per issue, led by the first refused mutation, not its dependants', () => {
    const dependant: Rollback = {
      mutationId: 'm-dep',
      name: 'comment.create',
      args: {},
      reason: { kind: 'dangling', anchor: { entity: 'issue', id: 'i42' } },
      issue: web42,
    };
    expect(
      rollbackNotices([dependant, rejected('archived'), rejected('forbidden'), rejected('not_found', web7)]),
    ).toEqual(['Couldn’t save WEB-42: this project is archived.', 'Couldn’t save WEB-7: you no longer have access.']);
  });

  it('tells a purge and a comment deleted elsewhere apart', () => {
    const purged: Rollback = {
      mutationId: 'm1',
      name: 'issue.set_title',
      args: {},
      reason: { kind: 'dangling', anchor: { entity: 'issue', id: 'i42' } },
      issue: web42,
    };
    const deletedComment: Rollback = {
      ...purged,
      mutationId: 'm2',
      reason: { kind: 'dangling', anchor: { entity: 'comment', id: 'c' } },
      issue: web7,
    };
    const purgedComment: Rollback = {
      ...deletedComment,
      mutationId: 'm3',
      reason: { kind: 'dangling', anchor: { entity: 'comment', id: 'c' }, purged: true },
      issue: web7,
    };
    expect(rollbackNotices([purged, deletedComment])).toEqual([
      'Couldn’t save WEB-42: you no longer have access.',
      'Couldn’t save WEB-7: this comment was deleted.',
    ]);
    // A comment that went with its issue was not deleted: the person lost access.
    expect(rollbackNotices([purgedComment])).toEqual(['Couldn’t save WEB-7: you no longer have access.']);
  });

  it('leaves dialog codes to the dialog, and gives changes without an issue one notice', () => {
    const other = (code: 'label_name_taken' | 'forbidden'): Rollback => ({ ...rejected(code), issue: null });
    expect(rollbackNotices([other('label_name_taken')])).toEqual([]);
    expect(rollbackNotices([other('forbidden'), other('forbidden')])).toEqual([
      'Couldn’t save your change: you can’t change this.',
    ]);
  });

  it('takes a refused estimate for a scale that changed, not for a bug', () => {
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const raise = vi.fn(() => 'toast');
    const estimate: Rollback = { ...rejected('validation_failed'), name: 'issue.set_estimate', args: { estimate: 4 } };
    showRollbackNotices([estimate], raise);
    expect(raise.mock.calls).toEqual([
      ['Couldn’t save WEB-42: the team’s estimate scale changed.', { kind: 'rollback' }],
    ]);
    expect(report).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('says an issue was saved without the estimate the server left out, and reports nothing', () => {
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const raise = vi.fn(() => 'toast');
    const dropped: Rollback = {
      mutationId: 'm-create',
      name: 'issue.create',
      args: { estimate: 4 },
      reason: { kind: 'estimate_dropped' },
      issue: web42,
    };
    showRollbackNotices([dropped], raise);
    expect(raise.mock.calls).toEqual([
      ['Saved WEB-42 without its estimate: the team’s estimate scale changed.', { kind: 'rollback' }],
    ]);
    expect(report).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('says an issue was saved without the milestone the server left out, or without both', () => {
    const create = { mutationId: 'm-create', name: 'issue.create' as const, args: {}, issue: web42 };
    const milestone: Rollback = { ...create, reason: { kind: 'milestone_dropped' } };
    expect(rollbackNotices([milestone])).toEqual(['Saved WEB-42 without its milestone: that milestone is gone.']);
    expect(rollbackNotices([{ ...create, reason: { kind: 'estimate_dropped' } }, milestone])).toEqual([
      'Saved WEB-42 without its estimate and milestone.',
    ]);
  });

  it('raises rollback toasts and reports rejections that mean a bug here', () => {
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const raise = vi.fn(() => 'toast');
    showRollbackNotices([rejected('validation_failed'), rejected('not_found', web7)], raise);
    expect(raise.mock.calls).toEqual([
      ['Couldn’t save WEB-42.', { kind: 'rollback' }],
      ['Couldn’t save WEB-7: you no longer have access.', { kind: 'rollback' }],
    ]);
    expect(report).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
