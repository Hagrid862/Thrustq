import { describe, expect, it } from 'vitest';
import { connectionGuard, NEEDS_CONNECTION_TEXT, REFUSED_TEXT, RELOAD_TEXT } from './connection-guard';
import type { SyncStopReason } from './status';

const status = (state: 'idle' | 'syncing' | 'offline' | 'error', stopped: SyncStopReason | null = null) => ({
  state,
  stopped,
});

describe('connectionGuard', () => {
  it('lets an online-only action run while sync runs and the indicator shows neither offline nor an error', () => {
    for (const state of ['idle', 'syncing'] as const) {
      expect(connectionGuard(true, status(state))).toEqual({ canEdit: true, online: true, unavailable: undefined });
    }
  });

  it('says "Needs a connection" offline, but edits still queue', () => {
    expect(connectionGuard(true, status('offline'))).toEqual({
      canEdit: true,
      online: false,
      unavailable: NEEDS_CONNECTION_TEXT,
    });
  });

  it('counts the error state as offline, as the indicator does', () => {
    expect(connectionGuard(true, status('error'))).toMatchObject({ canEdit: true, online: false });
  });

  it('blocks edits and online actions without an engine or once sync stopped', () => {
    expect(connectionGuard(false, status('idle'))).toEqual({
      canEdit: false,
      online: false,
      unavailable: NEEDS_CONNECTION_TEXT,
    });
    expect(connectionGuard(true, status('error', 'unauthorized'))).toMatchObject({ canEdit: false, online: false });
  });

  it('says that a change couldn’t be sent while the server refuses one', () => {
    expect(connectionGuard(true, status('error', 'refused')).unavailable).toBe(REFUSED_TEXT);
  });

  it('asks for a reload once only a reload starts sync again', () => {
    for (const stopped of ['client_error', 'upgrade_required'] as const) {
      expect(connectionGuard(true, status('error', stopped)).unavailable).toBe(RELOAD_TEXT);
    }
  });
});
