// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { id, rows } from '../lib/local-db/testing';
import { CURRENT_CYCLE, cycleRows, PAST_CYCLE } from '../lib/store/cycle-fixture';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { IssueActivity } from './issue-activity';

// P3, #425: the rollover entry reads "Moved to Cycle 2 (rollover)", not as the owner's own change.

function show(kind: 'cycle_rollover' | 'cycle_changed', data: Record<string, unknown>) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...cycleRows, activity_event: [{ ...rows.event(id('e1'), ISSUE), kind, data }] });
    tx.setStatus('ready');
  });
  return render(
    <StoreProvider store={store}>
      <IssueActivity eventId={id('e1')} />
    </StoreProvider>,
  );
}

afterEach(cleanup);

describe('IssueActivity', () => {
  it('shows the rollover with no person and no avatar', () => {
    const { container } = show('cycle_rollover', { from: PAST_CYCLE, to: CURRENT_CYCLE });
    expect(container.querySelector('p')?.textContent).toBe('Moved to Cycle 2 (rollover)');
    expect(container.textContent).not.toContain('Ana');
    // The avatar column holds an empty spacer; the initial of the avatar would be text in it.
    expect(container.querySelector('div > span')?.textContent).toBe('');
  });

  it('still names the person for a cycle that someone changed', () => {
    const { container } = show('cycle_changed', { from: PAST_CYCLE, to: CURRENT_CYCLE });
    expect(container.querySelector('p')?.textContent).toBe('Ana moved the issue from Cycle 1 to Cycle 2');
    expect(container.querySelector('div > span')?.textContent).not.toBe('');
    expect(screen.getByText(/ago|now|Dec/)).toBeTruthy();
  });
});
