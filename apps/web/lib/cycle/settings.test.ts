import { describe, expect, it, vi } from 'vitest';
import { id } from '../local-db/testing';
import {
  cycleFailureText,
  endCycle,
  renameCycle,
  setCycleDates,
  setCycleDescription,
  setCycleOptions,
  setCycleSettings,
} from './settings';

describe('sending the settings', () => {
  const engine = (settled: unknown) => ({ mutate: vi.fn(async () => ({ mutationId: 'm', settled })) });

  it('sends the key of the team with the changed settings only', async () => {
    const e = engine(Promise.resolve({ status: 'applied', result: {} }));
    expect(await setCycleSettings(e as never, id('b1'), { cycles_enabled: true })).toEqual({ kind: 'applied' });
    expect(e.mutate).toHaveBeenCalledWith('team.set_cycle_settings', { team_id: id('b1'), cycles_enabled: true });
  });

  it('maps a refusal for a member to not-owner and anything else to failed', async () => {
    const refused = (code: string) => engine(Promise.resolve({ status: 'rejected', code, message: code }));
    expect(await setCycleSettings(refused('forbidden') as never, id('b1'), {})).toEqual({ kind: 'not-owner' });
    expect(await renameCycle(refused('not_found') as never, id('e1'), 'x')).toEqual({ kind: 'failed' });
    expect(await renameCycle({ mutate: vi.fn().mockRejectedValue(new Error('x')) } as never, id('e1'), null)).toEqual({
      kind: 'failed',
    });
  });

  it('sends null to take a name off', async () => {
    const e = engine(Promise.resolve({ status: 'applied', result: {} }));
    await renameCycle(e as never, id('e1'), null);
    expect(e.mutate).toHaveBeenCalledWith('cycle.rename', { cycle_id: id('e1'), name: null });
  });

  it('sends the options, the dates, the end and the description under their own mutations', async () => {
    const e = engine(Promise.resolve({ status: 'applied', result: {} }));
    await setCycleOptions(e as never, id('b1'), { auto_add: true });
    await setCycleDates(e as never, id('e1'), { starts_on: '2027-01-04', ends_on: '2027-01-17' });
    await endCycle(e as never, id('e1'));
    await setCycleDescription(e as never, id('e1'), 'Ship it');
    expect(e.mutate.mock.calls).toEqual([
      ['team.set_cycle_options', { team_id: id('b1'), auto_add: true }],
      ['cycle.set_dates', { cycle_id: id('e1'), starts_on: '2027-01-04', ends_on: '2027-01-17' }],
      ['cycle.end', { cycle_id: id('e1') }],
      ['cycle.set_description', { cycle_id: id('e1'), description: 'Ship it' }],
    ]);
  });

  it('tells a refused date or end apart from a failure', async () => {
    const refused = engine(Promise.resolve({ status: 'rejected', code: 'invalid_cycle', message: 'x' }));
    const outcome = await endCycle(refused as never, id('e1'));
    expect(outcome).toEqual({ kind: 'invalid' });
    expect(cycleFailureText(outcome, 'end')).toContain('can’t be ended');
    expect(cycleFailureText(outcome, 'dates')).toContain('can’t be used');
    expect(cycleFailureText(outcome, 'settings')).toBe('Couldn’t change the cycle settings. Try again.');
  });

  it('says nothing for an applied change or one another tab sent', () => {
    expect(cycleFailureText({ kind: 'applied' }, 'settings')).toBeNull();
    expect(cycleFailureText({ kind: 'elsewhere' }, 'name')).toBeNull();
    expect(cycleFailureText({ kind: 'failed' }, 'name')).toBe('Couldn’t rename the cycle. Try again.');
    expect(cycleFailureText({ kind: 'not-owner' }, 'settings')).toBe('Only owners and admins can change cycles.');
  });
});
