import { describe, expect, it } from 'vitest';
import { slaAfter, slaRiskFrom, slaStateOf } from './sla.js';

const START = '2026-12-01T00:00:00.000Z';
const at = (hours: number) => new Date(Date.parse(START) + hours * 3_600_000).toISOString();
const times = (hours: number, completed: number | null = null) => ({
  sla_started_at: START,
  sla_breaches_at: at(hours),
  sla_completed_at: completed === null ? null : at(completed),
});
const stateAt = (of: ReturnType<typeof times>, hour: number) => slaStateOf(of, Date.parse(at(hour)))?.state;

describe('the state of an SLA', () => {
  it('is at risk in the last quarter of its time, and never longer than the last day', () => {
    expect(slaRiskFrom(times(8))).toBe(Date.parse(at(6)));
    expect(slaRiskFrom(times(240))).toBe(Date.parse(at(216)));
  });

  it('goes from on track through at risk to breached', () => {
    expect([0, 5, 6, 7, 8, 9].map((hour) => stateAt(times(8), hour))).toEqual([
      'on_track',
      'on_track',
      'at_risk',
      'at_risk',
      'breached',
      'breached',
    ]);
  });

  it('is met or missed once done, whatever the time is then', () => {
    expect(stateAt(times(8, 8), 100)).toBe('met');
    expect(stateAt(times(8, 9), 100)).toBe('missed');
  });

  it('is nothing for an issue without one', () => {
    expect(slaStateOf({ sla_started_at: null, sla_breaches_at: null, sla_completed_at: null }, 0)).toBeNull();
  });
});

describe('slaAfter', () => {
  const open = { status: 'todo' as const, priority: 'urgent' as const };

  it('starts again for a canceled issue that is reopened, and keeps the deadline of a done one', () => {
    const canceled = slaAfter({ ...open, ...times(4) }, { ...open, status: 'canceled' }, 4, at(1));
    expect(canceled.sla_breaches_at).toBeNull();
    const reopened = slaAfter({ ...open, status: 'canceled', ...canceled }, open, 4, at(10));
    expect(reopened).toEqual({ sla_started_at: at(10), sla_breaches_at: at(14), sla_completed_at: null });
    const undone = slaAfter({ ...open, status: 'done', ...times(4, 2) }, open, 4, at(10));
    expect(undone).toEqual(times(4));
  });

  it('leaves a change of anything else alone, and follows the team of a moved issue', () => {
    expect(slaAfter({ ...open, ...times(4) }, { ...open, status: 'in_progress' }, 8, at(1))).toEqual(times(4));
    expect(slaAfter({ ...open, ...times(4) }, open, 8, at(1), true)).toEqual(times(8));
    expect(slaAfter({ ...open, ...times(4) }, open, null, at(1), true).sla_breaches_at).toBeNull();
  });
});
