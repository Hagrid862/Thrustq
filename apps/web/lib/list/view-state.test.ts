import { describe, expect, it } from 'vitest';
import type { SyncStatus } from '../sync/status';
import { myIssuesViewState, teamViewState } from './view-state';

const pulled: SyncStatus = { state: 'idle', pending: 0, stopped: null, hasCopy: true };
const base = { identified: true, storeReady: true, sync: pulled, issueCount: 3 };

describe('myIssuesViewState', () => {
  it('lists the issues once the copy is there', () => {
    expect(myIssuesViewState(base)).toEqual({ kind: 'list' });
  });

  it('is empty only after the first pull, never before', () => {
    expect(myIssuesViewState({ ...base, issueCount: 0 })).toEqual({ kind: 'empty' });
    expect(myIssuesViewState({ ...base, issueCount: 0, sync: { ...pulled, hasCopy: false } })).toEqual({
      kind: 'loading',
    });
  });

  it('is never not-found, even while the copy catches up', () => {
    expect(myIssuesViewState({ ...base, sync: { ...pulled, state: 'syncing' } })).toEqual({ kind: 'list' });
    expect(
      myIssuesViewState({ ...base, issueCount: 0, sync: { ...pulled, hasCopy: false, state: 'offline' } }),
    ).toEqual({ kind: 'offline' });
  });

  it('shows the rows the copy holds before sync has said anything', () => {
    expect(myIssuesViewState({ ...base, sync: { ...pulled, hasCopy: false } })).toEqual({ kind: 'list' });
  });

  it('waits for the person and the store', () => {
    expect(myIssuesViewState({ ...base, identified: false })).toEqual({ kind: 'loading' });
    expect(myIssuesViewState({ ...base, storeReady: false })).toEqual({ kind: 'loading' });
  });

  it('shows the load error when sync stopped before a first pull', () => {
    const stopped: SyncStatus = { ...pulled, hasCopy: false, stopped: 'client_error' };
    expect(myIssuesViewState({ ...base, sync: stopped })).toEqual({ kind: 'error' });
  });
});

describe('teamViewState', () => {
  it('lists, or is empty, for a team the person may open', () => {
    expect(teamViewState({ ...base, teamFound: true })).toEqual({ kind: 'list' });
    expect(teamViewState({ ...base, teamFound: true, issueCount: 0 })).toEqual({ kind: 'empty' });
  });

  it('is not found for a team that is missing or closed to the person, once the copy has pulled', () => {
    expect(teamViewState({ ...base, teamFound: false })).toEqual({ kind: 'not-found' });
  });

  it('waits while the team may still be on its way', () => {
    expect(teamViewState({ ...base, teamFound: false, sync: { ...pulled, hasCopy: false } })).toEqual({
      kind: 'loading',
    });
  });
});
