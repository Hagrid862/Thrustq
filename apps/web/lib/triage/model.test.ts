import { describe, expect, it } from 'vitest';
import { compareTriage, durationText, isSnoozed, slaText } from './model';

const issue = (id: string, created: string, breaches: string | null = null) => ({
  id,
  created_at: created,
  sla_breaches_at: breaches,
  sla_completed_at: null,
  snoozed_until: null,
});

describe('the triage queue’s order', () => {
  it('puts the nearest SLA deadline first, then the longest waiting', () => {
    const queue = [
      issue('new', '2026-12-10T00:00:00.000Z'),
      issue('later', '2026-12-09T00:00:00.000Z', '2026-12-20T00:00:00.000Z'),
      issue('old', '2026-12-01T00:00:00.000Z'),
      issue('soon', '2026-12-11T00:00:00.000Z', '2026-12-12T00:00:00.000Z'),
    ];
    expect(queue.sort(compareTriage).map((entry) => entry.id)).toEqual(['soon', 'later', 'old', 'new']);
  });

  it('hides a snoozed issue only until its time', () => {
    const until = { snoozed_until: '2026-12-10T09:00:00.000Z' };
    expect(isSnoozed(until, Date.parse('2026-12-10T08:59:00.000Z'))).toBe(true);
    expect(isSnoozed(until, Date.parse('2026-12-10T09:00:00.000Z'))).toBe(false);
    expect(isSnoozed({ snoozed_until: null }, 0)).toBe(false);
  });
});

describe('the words of an SLA', () => {
  it('counts in the largest whole unit, at least a minute', () => {
    expect([0, 59 * 60_000, 3_600_000, 47 * 3_600_000, 72 * 3_600_000].map(durationText)).toEqual([
      '1m',
      '59m',
      '1h',
      '47h',
      '3d',
    ]);
    expect(durationText(-2 * 3_600_000)).toBe('2h');
  });

  it('says the state, not only the time', () => {
    expect(slaText('at_risk', 3_600_000)).toEqual({ short: '1h', long: 'SLA at risk: 1h left' });
    expect(slaText('breached', -3_600_000)).toEqual({ short: '+1h', long: 'SLA breached 1h ago' });
    expect(slaText('met', 0).long).toBe('SLA met');
    expect(slaText('missed', -60_000).long).toBe('SLA missed by 1m');
  });
});
