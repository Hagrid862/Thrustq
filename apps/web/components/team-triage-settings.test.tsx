// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { rows, TEAM } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { issueRows } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { MutationOutcome, SyncEngine } from '../lib/sync/engine';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import { findPicker } from '../lib/testing/overlay';
import { fakeEngine, IDLE, OFFLINE } from './issue-picker-testing';
import { TeamTriageSettings } from './team-triage-settings';

afterEach(cleanup);

function setup({ answer, status = IDLE }: { answer?: MutationOutcome; status?: SyncStatus } = {}) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed(issueRows);
    tx.setStatus('ready');
  });
  const { engine, mutate } = fakeEngine(answer, status);
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: rows.workspace().id }}>
        <SyncEngineProvider value={engine as SyncEngine}>
          <TeamTriageSettings teamId={TEAM} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { mutate, user };
}

const queue = () => screen.getByRole('switch', { name: 'Triage queue' });

describe('the Triage and SLA section of team settings (#708)', () => {
  it('turns the queue on', async () => {
    const { mutate, user } = setup();
    await user.click(queue());
    expect(mutate).toHaveBeenCalledWith('team.set_triage', { team_id: TEAM, enabled: true });
  });

  it('sets the SLA of one priority', async () => {
    const { mutate, user } = setup();
    await user.click(screen.getByRole('button', { name: 'Urgent SLA: No SLA' }));
    const picker = await findPicker('Urgent SLA');
    await user.click(picker.querySelectorAll('[role="option"]')[1] as HTMLElement);
    expect(mutate).toHaveBeenCalledWith('team.set_sla_rules', { team_id: TEAM, urgent: 4 });
  });

  it('says when the server refuses', async () => {
    const refused = { status: 'rejected', code: 'forbidden', message: 'x' } as unknown as MutationOutcome;
    const { user } = setup({ answer: refused });
    await user.click(queue());
    expect((await screen.findByRole('alert')).textContent).toBe('Only owners and admins can change this.');
  });

  it('sends nothing while offline', async () => {
    const { mutate, user } = setup({ status: OFFLINE });
    await user.click(queue());
    expect(mutate).not.toHaveBeenCalled();
  });
});
