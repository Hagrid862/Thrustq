import { describe, expect, it } from 'vitest';
import {
  BURNUP_MAX_DAYS,
  buckets,
  burnupDays,
  completedAt,
  durationStats,
  groupRecords,
  percentile,
  rangeStart,
  recordsBehind,
  startedAt,
  statusStays,
  statusSteps,
  type TimedIssue,
  timeInStatus,
} from './compute';

const at = (date: string) => `${date}T12:00:00.000Z`;
const step = (date: string, from: string, to: string) => ({ at: at(date), from, to });

function timed(
  status: TimedIssue['issue']['status'],
  steps: TimedIssue['steps'] = [],
  fields: { created?: string; updated?: string; confirmed?: TimedIssue['confirmed'] } = {},
): TimedIssue {
  return {
    issue: { status, created_at: at(fields.created ?? '2026-12-01'), updated_at: at(fields.updated ?? '2026-12-20') },
    confirmed: fields.confirmed ?? status,
    steps,
  };
}

describe('when an issue was started and finished', () => {
  it('reads the status changes, oldest first, and nothing else of the Activity', () => {
    const event = (kind: string, date: string, data: object) => ({ kind, data, created_at: at(date) }) as never;
    expect(
      statusSteps([
        event('status_changed', '2026-12-05', { from: 'todo', to: 'done' }),
        event('priority_changed', '2026-12-04', { from: 'none', to: 'high' }),
        event('status_changed', '2026-12-02', { from: 'backlog', to: 'todo' }),
      ]),
    ).toEqual([step('2026-12-02', 'backlog', 'todo'), step('2026-12-05', 'todo', 'done')]);
  });

  it('takes the last change to Done, and the first start', () => {
    const reopened = timed('done', [
      step('2026-12-02', 'todo', 'in_progress'),
      step('2026-12-03', 'in_progress', 'done'),
      step('2026-12-04', 'done', 'in_progress'),
      step('2026-12-09', 'in_progress', 'done'),
    ]);
    expect(completedAt(reopened)).toBe(at('2026-12-09'));
    expect(startedAt(reopened)).toBe(at('2026-12-02'));
  });

  it('has no finish for an issue that is not Done now', () => {
    expect(completedAt(timed('todo', [step('2026-12-02', 'todo', 'done'), step('2026-12-03', 'done', 'todo')]))).toBe(
      null,
    );
    expect(completedAt(timed('canceled'))).toBe(null);
  });

  it('reads an issue made as Done or In Progress from the day it was made', () => {
    expect(completedAt(timed('done'))).toBe(at('2026-12-01'));
    expect(startedAt(timed('done'))).toBe(null);
    expect(startedAt(timed('in_progress'))).toBe(at('2026-12-01'));
    expect(startedAt(timed('done', [step('2026-12-03', 'in_review', 'done')]))).toBe(at('2026-12-01'));
  });

  it('keeps the start of an issue made In Progress while its Done is not sent yet', () => {
    expect(startedAt(timed('done', [], { confirmed: 'in_progress' }))).toBe(at('2026-12-01'));
  });

  it('reads a change not sent yet as finished when the issue was last updated', () => {
    expect(completedAt(timed('done', [], { confirmed: 'todo' }))).toBe(at('2026-12-20'));
    // The issue says Done and its entry is not pulled yet.
    expect(completedAt(timed('done', [step('2026-12-02', 'backlog', 'todo')]))).toBe(at('2026-12-20'));
  });
});

describe('the numbers of a group', () => {
  it('interpolates percentiles and averages', () => {
    expect(percentile([], 0.5)).toBe(0);
    expect(percentile([4], 0.75)).toBe(4);
    expect(durationStats([10, 1, 2, 3])).toEqual({ issues: 4, median: 2.5, average: 4, p75: 4.75 });
  });

  it('counts a record under each of its slices and segments', () => {
    const groups = groupRecords([
      { slices: ['a', 'b'], segments: ['x'], value: 2 },
      { slices: ['a'], segments: ['x', 'y'], value: 3 },
    ]);
    expect(groups.get('a')?.values).toEqual([2, 3]);
    expect(groups.get('a')?.segments.get('x')).toEqual([2, 3]);
    expect(groups.get('a')?.segments.get('y')).toEqual([3]);
    expect(groups.get('b')?.values).toEqual([2]);
  });
});

describe('time', () => {
  it('starts a range so that it ends today', () => {
    expect(rangeStart('4w', '2026-12-28')).toBe('2026-12-01');
    expect(rangeStart('all', '2026-12-28')).toBe(null);
  });

  it('lists every week from Monday and every month, the empty ones too', () => {
    expect(buckets('2026-12-02', '2026-12-16', 'week')).toEqual(['2026-11-30', '2026-12-07', '2026-12-14']);
    expect(buckets('2026-11-30', '2027-01-01', 'month')).toEqual(['2026-11-01', '2026-12-01', '2027-01-01']);
  });
});

describe('a burn-up', () => {
  it('counts what there was at the end of each day, and today as the issues are', () => {
    const days = burnupDays(
      [
        timed('done', [step('2026-12-02', 'todo', 'in_progress'), step('2026-12-04', 'in_progress', 'done')]),
        timed('canceled', [step('2026-12-03', 'todo', 'canceled')], { created: '2026-12-02' }),
        // Not sent yet: today says Done, the days before what the server has.
        timed('done', [], { created: '2026-12-03', confirmed: 'todo' }),
      ],
      '2026-12-01',
      '2026-12-05',
    );
    expect(days.map((day) => [day.date.slice(-2), day.scope, day.started, day.completed])).toEqual([
      ['01', 1, 0, 0],
      ['02', 2, 1, 0],
      ['03', 2, 1, 0],
      ['04', 2, 0, 1],
      ['05', 2, 0, 2],
    ]);
  });

  it('keeps the last change of a day, and carries what happened before the range into it', () => {
    const days = burnupDays(
      [
        timed('todo', [step('2026-12-02', 'todo', 'done'), step('2026-12-02', 'done', 'todo')]),
        timed('done', [step('2026-12-01', 'todo', 'done')], { created: '2026-11-01' }),
      ],
      '2026-12-02',
      '2026-12-03',
    );
    expect(days.map((day) => [day.scope, day.completed])).toEqual([
      [2, 1],
      [2, 1],
    ]);
  });

  it('leaves out what waits in triage and what is a duplicate (#708)', () => {
    const days = burnupDays([timed('triage'), timed('duplicate'), timed('todo')], '2026-12-03', '2026-12-03');
    expect(days.map((day) => day.scope)).toEqual([1]);
  });

  it('starts all time at the first issue, held to a limit', () => {
    expect(burnupDays([timed('todo')], null, '2026-12-03').map((day) => day.scope)).toEqual([1, 1, 1]);
    const old = burnupDays([timed('todo', [], { created: '2015-01-01' })], null, '2026-12-03');
    expect(old).toHaveLength(BURNUP_MAX_DAYS);
    expect(old[0]?.scope).toBe(1);
  });
});

describe('time in a status', () => {
  const now = at('2026-12-21');
  const reopened = timed('in_review', [
    step('2026-12-02', 'todo', 'in_review'),
    step('2026-12-05', 'in_review', 'in_progress'),
    step('2026-12-10', 'in_progress', 'in_review'),
  ]);

  it('adds up every stay, the running one to now', () => {
    expect(timeInStatus(reopened, 'in_review', now)).toEqual({ days: 3 + 11, last: now });
    expect(timeInStatus(reopened, 'in_progress', now)).toEqual({ days: 5, last: at('2026-12-10') });
    expect(timeInStatus(reopened, 'todo', now)).toEqual({ days: 1, last: at('2026-12-02') });
    expect(timeInStatus(reopened, 'backlog', now)).toBeNull();
  });

  it('ends the running stay when the issue was archived', () => {
    const archived = { ...reopened, issue: { ...reopened.issue, archived_at: at('2026-12-12') } };
    expect(timeInStatus(archived, 'in_review', now)).toEqual({ days: 3 + 2, last: at('2026-12-12') });
  });

  it('counts a change still queued from the issue’s last update', () => {
    const queued = timed('in_progress', [], { confirmed: 'todo', updated: '2026-12-11' });
    expect(statusStays(queued, now)).toEqual([
      { status: 'todo', from: at('2026-12-01'), to: at('2026-12-11') },
      { status: 'in_progress', from: at('2026-12-11'), to: now },
    ]);
  });
});

describe('the issues behind a chart', () => {
  const record = (id: string, slices: string[], segments: string[], value: number) => ({
    id,
    date: '2026-12-01',
    slices,
    segments,
    value,
  });
  const records = [
    record('a', ['ben'], ['bug'], 1),
    record('b', ['ben', 'ana'], ['feature', 'bug'], 5),
    record('c', ['ana'], [''], 3),
  ];
  const ids = (slice: string | null, segments: string[] | null) =>
    recordsBehind(records, slice, segments).map((each) => each.id);

  it('takes a bar, a segment of it or everything, each issue once, the largest first', () => {
    expect(ids('ben', null)).toEqual(['b', 'a']);
    expect(ids('ana', ['', 'bug'])).toEqual(['b', 'c']);
    expect(ids('ben', ['feature'])).toEqual(['b']);
    expect(ids(null, null)).toEqual(['b', 'c', 'a']);
  });
});
