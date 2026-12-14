import { describe, expect, it } from 'vitest';
import { type ProjectViewInputs, projectViewState } from './view-state';

const base: ProjectViewInputs = {
  identified: true,
  storeReady: true,
  projectFound: true,
  sync: { state: 'idle', stopped: null, hasCopy: true },
  issueCount: 3,
};

const state = (change: Partial<ProjectViewInputs>) => projectViewState({ ...base, ...change }).kind;

describe('projectViewState', () => {
  it('shows the list when the project has issues', () => {
    expect(state({})).toBe('list');
  });

  it('shows the empty project when it has none, whatever the connection', () => {
    expect(state({ issueCount: 0 })).toBe('empty');
    expect(state({ issueCount: 0, sync: { state: 'offline', stopped: null, hasCopy: true } })).toBe('empty');
  });

  it('shows no results only when filters hide every issue', () => {
    expect(state({ filtersActive: true, matchingCount: 0 })).toBe('no-results');
    expect(state({ filtersActive: true, matchingCount: 2 })).toBe('list');
    expect(state({ filtersActive: false, matchingCount: 0 })).toBe('list');
    expect(state({ issueCount: 0, filtersActive: true, matchingCount: 0 })).toBe('empty');
  });

  it('loads while the copy is not open or not read', () => {
    expect(state({ identified: false })).toBe('loading');
    expect(state({ storeReady: false })).toBe('loading');
    expect(state({ storeReady: false, projectFound: false })).toBe('loading');
  });

  it('says offline when there is no copy and no connection', () => {
    const offline = { state: 'offline', stopped: null, hasCopy: false } as const;
    expect(state({ identified: false, sync: offline })).toBe('offline');
    expect(state({ projectFound: false, sync: offline })).toBe('offline');
  });

  it('is Not found only after the first pull', () => {
    const pulled = { state: 'idle', stopped: null, hasCopy: true } as const;
    expect(state({ projectFound: false, sync: pulled })).toBe('not-found');
    expect(state({ projectFound: false, sync: { ...pulled, state: 'offline' } })).toBe('not-found');
  });

  it('keeps loading while the first pull is on its way', () => {
    expect(state({ projectFound: false, sync: { state: 'syncing', stopped: null, hasCopy: false } })).toBe('loading');
    // A project just created is in the copy only after the pull that follows its push.
    expect(state({ projectFound: false, sync: { state: 'syncing', stopped: null, hasCopy: true } })).toBe('loading');
    expect(state({ projectFound: false, sync: { state: 'idle', stopped: null, hasCopy: false } })).toBe('loading');
  });

  it('reports an error when sync failed or stopped before the project arrived', () => {
    expect(state({ projectFound: false, sync: { state: 'error', stopped: null, hasCopy: false } })).toBe('error');
    expect(state({ projectFound: false, sync: { state: 'error', stopped: 'client_error', hasCopy: false } })).toBe(
      'error',
    );
  });
});
