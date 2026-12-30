import { notificationTypeSchema } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, rows, WORKSPACE } from '../local-db/testing';
import { Query } from '../store/query';
import { ANA, BEN, sidebarRows } from '../store/sidebar-fixture';
import { Store } from '../store/store';
import { NOTIFICATION_TYPES, selectPreferences } from './preferences';

function read(userId: string, preference: object[] = []) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...sidebarRows, notification_preference: preference as never });
    tx.setStatus('ready');
  });
  return selectPreferences(new Query(store), userId, WORKSPACE);
}

const row = (rowId: string, userId: string, type: string, in_app: boolean, email: boolean, workspace = WORKSPACE) => ({
  ...rows.preference(rowId),
  user_id: userId,
  workspace_id: workspace,
  type,
  in_app,
  email,
});

describe('selectPreferences', () => {
  it('lists every type, in the order of P7', () => {
    expect(NOTIFICATION_TYPES).toEqual([
      'assigned',
      'mentioned',
      'commented',
      'status_changed',
      'reacted',
      'reminder',
      'due_soon',
      'initiative_updated',
      'pull_request',
    ]);
    expect([...NOTIFICATION_TYPES].sort()).toEqual([...notificationTypeSchema.options].sort());
    expect(read(ANA).map((entry) => entry.type)).toEqual(NOTIFICATION_TYPES);
  });

  it('gives the defaults of P11 when nothing was set: in-app on, email on for assigned and mentioned only', () => {
    expect(read(ANA)).toEqual([
      { type: 'assigned', in_app: true, email: true },
      { type: 'mentioned', in_app: true, email: true },
      { type: 'commented', in_app: true, email: false },
      { type: 'status_changed', in_app: true, email: false },
      { type: 'reacted', in_app: true, email: false },
      { type: 'reminder', in_app: true, email: false },
      { type: 'due_soon', in_app: true, email: false },
      { type: 'initiative_updated', in_app: true, email: false },
      { type: 'pull_request', in_app: true, email: false },
    ]);
  });

  it('takes the person’s own row over the default, for one type only', () => {
    const result = read(ANA, [row(id('b1'), ANA, 'commented', false, true)]);
    expect(result.find((entry) => entry.type === 'commented')).toEqual({
      type: 'commented',
      in_app: false,
      email: true,
    });
    expect(result.find((entry) => entry.type === 'assigned')).toEqual({ type: 'assigned', in_app: true, email: true });
  });

  it('ignores the rows of other people and of other workspaces', () => {
    const result = read(ANA, [
      row(id('b1'), BEN, 'commented', false, false),
      row(id('b2'), ANA, 'assigned', false, false, id('99')),
    ]);
    expect(result).toEqual(read(ANA));
  });
});
