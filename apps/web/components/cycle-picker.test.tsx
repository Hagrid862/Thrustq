// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { CURRENT_CYCLE, cycleRows, cycleStore, NEXT_CYCLE, NOW, PAST_CYCLE } from '../lib/store/cycle-fixture';
import { ISSUE } from '../lib/store/issue-fixture';
import { CyclePicker } from './cycle-picker';
import { fakeEngine, openWithKeyboard, optionTexts, renderPicker } from './issue-picker-testing';

const picker = (issueId: string) => <CyclePicker issueId={issueId} trigger={<button type="button">Cycle</button>} />;
const list = () => screen.getByRole('listbox', { name: 'Set cycle' });

describe('CyclePicker', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    resetAnnouncements();
  });

  it('lists No cycle, then the running and upcoming cycles of the issue’s team, with their dates', async () => {
    const { user } = renderPicker(picker, { store: cycleStore() });
    await openWithKeyboard(user, 'Cycle');
    // Not the over cycle, not the Apps team's cycle.
    expect(optionTexts(list())).toEqual([
      'No cycle',
      'Cycle 2 · Dec 14 – Dec 27 · Current',
      'Cycle 3 · Dec 28 – Jan 10, 2027',
      'Cycle 4 · Jan 11, 2027 – Jan 24, 2027',
    ]);
    expect(screen.getByRole('option', { name: 'No cycle' }).getAttribute('aria-selected')).toBe('true');
  });

  it('sets the cycle with the keyboard alone and announces it', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine, store: cycleStore() });
    await openWithKeyboard(user, 'Cycle');
    await user.keyboard('cycle 3{Enter}');
    expect(fake.mutate).toHaveBeenCalledWith('issue.set_cycle', { issue_id: ISSUE, cycle_id: NEXT_CYCLE });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cycle' }));
    expect(getAnnouncements().map((entry) => entry.text)).toContain('Added to Cycle 3');
  });

  it('clears the cycle with No cycle, and checks the one the issue is in', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine, store: cycleStore({ cycle_id: CURRENT_CYCLE }) });
    await openWithKeyboard(user, 'Cycle');
    expect(screen.getByRole('option', { name: /^Cycle 2/ }).getAttribute('aria-selected')).toBe('true');
    await user.keyboard('no cycle{Enter}');
    expect(fake.mutate).toHaveBeenCalledWith('issue.set_cycle', { issue_id: ISSUE, cycle_id: null });
    expect(getAnnouncements().map((entry) => entry.text)).toContain('Removed from cycle');
  });

  it('does nothing when the cycle picked is the one the issue is in', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine, store: cycleStore({ cycle_id: CURRENT_CYCLE }) });
    await openWithKeyboard(user, 'Cycle');
    await user.keyboard('cycle 2{Enter}');
    expect(fake.mutate).not.toHaveBeenCalled();
  });

  it('still shows an over cycle the issue is in, so the person can see it and leave it', async () => {
    const { user } = renderPicker(picker, { store: cycleStore({ cycle_id: PAST_CYCLE }) });
    await openWithKeyboard(user, 'Cycle');
    expect(optionTexts(list())[1]).toBe('Cycle 1 · Nov 30 – Dec 13');
    expect(screen.getByRole('option', { name: /^Cycle 1/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('offers only No cycle while the team has cycles off, and an issue in a cycle can still leave it', async () => {
    const off = { team: cycleRows.team.map((team) => ({ ...team, cycles_enabled: false })) };
    const { user } = renderPicker(picker, { store: cycleStore({ cycle_id: CURRENT_CYCLE }, off) });
    await openWithKeyboard(user, 'Cycle');
    expect(optionTexts(list())).toEqual(['No cycle', 'Cycle 2 · Dec 14 – Dec 27 · Current']);
  });
});
