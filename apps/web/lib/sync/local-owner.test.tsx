// @vitest-environment jsdom
/** Who the copies on this device belong to, once the session says who is signed in (sync-protocol.md, decision 57). */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/error';
import { discardedText, forgetOthers } from '../auth/forget-others';
import { redirectToSignIn } from '../auth/redirect';
import { legacyDashboard, legacyKey } from '../insights/dashboard';
import { readCommentDraft, writeCommentDraft } from '../issue/comment-drafts';
import { emptyDraft, keepCreateDraft, readKeptCreateDraft } from '../issue/create-issue';
import { enqueueMutation, listLocalDatabases, openLocalDatabase, uuid7 } from '../local-db';
import { ANA, BEN, id, useFreshIndexedDb, WORKSPACE } from '../local-db/testing';
import { Store } from '../store/store';
import { clearToasts, getToasts } from '../toast';
import { manualEnvironment } from './environment';
import { markSignIn } from './identity-hint';
import { SyncProvider, useSyncEngine, useSyncIdentity, whoIsSignedIn } from './provider';
import { openWorkspaceSync, type StartOptions, type SyncIdentity, writeIdentityHint } from './start';
import { KEEP_FORMS_EVENT } from './upgrade';

const ana = { userId: ANA, workspaceId: WORKSPACE };
const ben = { userId: BEN, workspaceId: WORKSPACE };
const OTHER_WORKSPACE = id('999');

const never = () => new Promise<never>(() => {});
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const signedOut = () => new ApiRequestError('Sign in', { code: 'unauthorized', status: 401 });
const offline = () => new ApiRequestError('Network error', { code: 'network_error', status: 0 });

async function seed(userId: string, workspaceId = WORKSPACE) {
  const { db } = await openLocalDatabase(userId, workspaceId);
  await enqueueMutation(db, {
    mutation_id: uuid7(),
    name: 'issue.set_status',
    args: { issue_id: id('d1'), status: 'done' },
  });
  db.close();
}

const databases = async () =>
  (await listLocalDatabases()).map(({ userId, workspaceId }) => `${userId}:${workspaceId}`).sort();

const hint = (slug: string) => localStorage.getItem(`thrustq:workspace:${slug}`);

const opened: SyncIdentity[] = [];
const stopped: SyncIdentity[] = [];
const sent: string[] = [];
const opening: Promise<unknown>[] = [];

/** The real open, with endpoints that never answer. */
function open(identity: SyncIdentity, store: Store, options: StartOptions = {}) {
  const copy = openCopy(identity, store, options);
  opening.push(copy);
  return copy;
}

async function openCopy(identity: SyncIdentity, store: Store, options: StartOptions) {
  opened.push(identity);
  const copy = await openWorkspaceSync(identity, store, {
    ...options,
    send: (_request, signal) => {
      sent.push(`push:${identity.userId}`);
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    },
    sendPull: (_request, signal) => {
      sent.push(`pull:${identity.userId}`);
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    },
    pushDelay: 0,
    environment: manualEnvironment(),
    lock: (_name, run) => run(),
  });
  return {
    ...copy,
    stop: () => {
      stopped.push(identity);
      copy.stop();
    },
  };
}

function Probe() {
  const identity = useSyncIdentity();
  const engine = useSyncEngine();
  return (
    <p data-testid="probe">
      {identity?.userId ?? 'nobody'} {engine ? 'syncing' : 'no engine'}
    </p>
  );
}

const navigate = vi.fn();
const probe = () => screen.getByTestId('probe').textContent;

function renderProvider(identify: (slug: string) => Promise<SyncIdentity | null>) {
  return render(
    <SyncProvider
      workspace="acme"
      identify={identify}
      open={open}
      environment={manualEnvironment()}
      navigate={navigate}
    >
      <Probe />
    </SyncProvider>,
  );
}

function stubMe(userId: string, workspace: { id: string; slug: string } | null) {
  const me = {
    user: { id: userId, email: 'ana@example.com', name: null },
    workspace: workspace && { ...workspace, name: 'Acme', role: 'member' },
    workspaces: workspace ? [{ ...workspace, name: 'Acme', role: 'member', logoId: null }] : [],
    canCreateWorkspace: false,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(me)),
  );
}

beforeEach(() => {
  useFreshIndexedDb();
  localStorage.clear();
  sessionStorage.clear();
  opened.length = 0;
  stopped.length = 0;
  sent.length = 0;
  navigate.mockClear();
});
// A test may end while a copy is still opening. The unmounted provider stops it once it is open: that has to happen
// here, not in the next test, where it would count as a stop of that test's copy.
afterEach(async () => {
  cleanup();
  await Promise.allSettled(opening.splice(0));
  await sleep(0);
  vi.unstubAllGlobals();
});

describe('after a 401', () => {
  it('opens no copy without a confirmed session, and keeps the queue', async () => {
    await seed(ANA);
    writeIdentityHint('acme', ana);
    writeIdentityHint('globex', ana);
    const first = renderProvider(() => Promise.reject(signedOut()));
    await waitFor(() => expect(hint('acme')).toBeNull());
    expect(hint('globex')).toBeNull();
    first.unmount();
    opened.length = 0;

    renderProvider(() => Promise.reject(offline()));
    await sleep(100);
    expect(opened).toEqual([]);
    expect(probe()).toBe('nobody no engine');
    expect(await databases()).toEqual([`${ANA}:${WORKSPACE}`]);
  });

  it('forgets who was here when any request answers 401', () => {
    writeIdentityHint('acme', ana);
    window.history.replaceState(null, '', '/sign-in');
    redirectToSignIn();
    expect(hint('acme')).toBeNull();
    window.history.replaceState(null, '', '/');
  });
});

describe('once a person is confirmed', () => {
  it("deletes other people's copies, hints and drafts, also with no hint for this address", async () => {
    await seed(ANA);
    writeIdentityHint('globex', ana);
    writeCommentDraft({ userId: ANA, workspaceId: WORKSPACE, issueId: id('d1') }, 'Ana was typing');
    writeCommentDraft({ userId: BEN, workspaceId: WORKSPACE, issueId: id('d1') }, 'Ben was typing');
    keepCreateDraft(ana, { ...emptyDraft(id('d2')), title: 'Ana had a form open' });
    keepCreateDraft(ben, { ...emptyDraft(id('d2')), title: 'Ben had a form open' });
    localStorage.setItem('thrustq-quick-markdown', JSON.stringify({ owner: `${ANA}:${WORKSPACE}`, texts: ['1:2'] }));
    localStorage.setItem(legacyKey(ana), '["slice=project"]');
    localStorage.setItem(legacyKey(ben), '["slice=project"]');

    renderProvider(async () => ben);
    await waitFor(() => expect(probe()).toBe(`${BEN} syncing`));

    expect(await databases()).toEqual([`${BEN}:${WORKSPACE}`]);
    expect(hint('globex')).toBeNull();
    expect(readCommentDraft({ userId: ANA, workspaceId: WORKSPACE, issueId: id('d1') })).toBe('');
    expect(readCommentDraft({ userId: BEN, workspaceId: WORKSPACE, issueId: id('d1') })).toBe('Ben was typing');
    expect(readKeptCreateDraft(ana)).toBeNull();
    expect(readKeptCreateDraft(ben)?.title).toBe('Ben had a form open');
    expect(localStorage.getItem('thrustq-quick-markdown')).toBeNull();
    expect(legacyDashboard(ana)).toBeNull();
    expect(legacyDashboard(ben)).toEqual(['slice=project']);
  });

  it('deletes the copy of a workspace the person is no longer in', async () => {
    await seed(ANA);
    writeIdentityHint('acme', ana);
    writeCommentDraft({ userId: ANA, workspaceId: WORKSPACE, issueId: id('d1') }, 'Ana was typing');
    keepCreateDraft(ana, { ...emptyDraft(id('d2')), title: 'Ana had a form open' });
    stubMe(ANA, null);

    await expect(whoIsSignedIn('acme')).resolves.toBeNull();

    expect(await databases()).toEqual([]);
    expect(hint('acme')).toBeNull();
    expect(readCommentDraft({ userId: ANA, workspaceId: WORKSPACE, issueId: id('d1') })).toBe('');
    expect(readKeptCreateDraft(ana)).toBeNull();
  });

  it('keeps the copy, hint and draft of every workspace the person is in (#716)', async () => {
    await seed(ANA);
    await seed(ANA, OTHER_WORKSPACE);
    await seed(ANA, id('998'));
    writeIdentityHint('acme', ana);
    writeIdentityHint('second', { userId: ANA, workspaceId: OTHER_WORKSPACE });
    writeIdentityHint('left', { userId: ANA, workspaceId: id('998') });
    const draft = { userId: ANA, workspaceId: OTHER_WORKSPACE, issueId: id('d1') };
    writeCommentDraft(draft, 'Kept');

    await forgetOthers({ userId: ANA, workspaceIds: [WORKSPACE, OTHER_WORKSPACE] });

    expect(await databases()).toEqual([`${ANA}:${WORKSPACE}`, `${ANA}:${OTHER_WORKSPACE}`].sort());
    expect([hint('acme'), hint('second'), hint('left')].map(Boolean)).toEqual([true, true, false]);
    expect(readCommentDraft(draft)).toBe('Kept');
  });

  it("keeps the person's own current workspace when another address is asked about", async () => {
    await seed(ANA);
    await seed(ANA, OTHER_WORKSPACE);
    await seed(BEN);
    writeIdentityHint('acme', ana);
    stubMe(ANA, { id: WORKSPACE, slug: 'acme' });

    await expect(whoIsSignedIn('globex')).resolves.toBeNull();

    expect(await databases()).toEqual([`${ANA}:${WORKSPACE}`]);
    expect(hint('acme')).not.toBeNull();
  });

  // The check itself deletes the other person's database, under the copy this page has open.
  it.each([
    ['', false],
    [' while its copy is read-only on screen', true],
  ])('opens the new person’s copy after the previous one was deleted%s', async (_, wait) => {
    await seed(ANA);
    writeIdentityHint('acme', ana);
    stubMe(BEN, { id: WORKSPACE, slug: 'acme' });

    renderProvider(async (slug) => {
      if (wait) await waitFor(() => expect(opened).toEqual([ana]));
      return whoIsSignedIn(slug);
    });

    await waitFor(() => expect(probe()).toBe(`${BEN} syncing`), { timeout: 5000 });
    expect(await databases()).toEqual([`${BEN}:${WORKSPACE}`]);
    expect(sent.filter((entry) => entry.endsWith(ANA))).toEqual([]);
    expect(navigate).not.toHaveBeenCalled();
  });

  /** Each `GET /api/auth/me` answers as `answers` says; the other tab's sign-in happens while it is on its way. */
  function stubOvertaken(answers: (call: number) => { asked: string; otherTab: SyncIdentity | null }) {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const { asked, otherTab } = answers(calls++);
        if (otherTab) writeIdentityHint('acme', otherTab);
        return Response.json({
          user: { id: asked, email: 'ana@example.com', name: null },
          workspace: { id: WORKSPACE, slug: 'acme', name: 'Acme', role: 'member' },
          workspaces: [{ id: WORKSPACE, slug: 'acme', name: 'Acme', role: 'member', logoId: null }],
          canCreateWorkspace: false,
        });
      }),
    );
  }

  // Signed in as Ben in another tab while the first request was on its way.
  const overtakenOnce = (call: number) => (call === 0 ? { asked: ANA, otherTab: ben } : { asked: BEN, otherTab: null });

  it('asks again when another tab’s confirmation overtook an answer, and opens nothing of the old one', async () => {
    await seed(BEN);
    stubOvertaken(overtakenOnce);

    renderProvider(whoIsSignedIn);

    await waitFor(() => expect(probe()).toBe(`${BEN} syncing`));
    expect(opened).toEqual([ben]);
    expect(await databases()).toEqual([`${BEN}:${WORKSPACE}`]);
    expect(hint('acme')).toContain(BEN);
  });

  it('asks again when someone signed in while the answer was on its way, before their hint is written', async () => {
    await seed(BEN);
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const asked = calls++ === 0 ? ANA : BEN;
        if (asked === ANA) markSignIn();
        return Response.json({
          user: { id: asked, email: 'ana@example.com', name: null },
          workspace: { id: WORKSPACE, slug: 'acme', name: 'Acme', role: 'member' },
          workspaces: [{ id: WORKSPACE, slug: 'acme', name: 'Acme', role: 'member', logoId: null }],
          canCreateWorkspace: false,
        });
      }),
    );

    await expect(whoIsSignedIn('acme')).resolves.toMatchObject(ben);

    expect(await databases()).toEqual([`${BEN}:${WORKSPACE}`]);
  });

  it('deletes no database when someone signs in while it counts what would be lost', async () => {
    await seed(BEN);
    let asked = 0;

    await forgetOthers({ userId: ANA, workspaceIds: [WORKSPACE] }, () => asked++ > 0);

    expect(await databases()).toEqual([`${BEN}:${WORKSPACE}`]);
    expect(asked).toBeGreaterThan(1);
  });

  it('gives up without deleting anything when every answer is overtaken', async () => {
    await seed(BEN);
    stubOvertaken((call) => ({ asked: ANA, otherTab: { userId: id(`90${call}`), workspaceId: WORKSPACE } }));

    await expect(whoIsSignedIn('acme')).rejects.toThrow('kept changing');

    expect(await databases()).toEqual([`${BEN}:${WORKSPACE}`]);
    expect(hint('acme')).not.toBeNull();
  });

  it('deletes nothing when another tab confirmed someone else while its own copy was opening', async () => {
    await seed(ANA);
    writeIdentityHint('acme', ana);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let answered = false;
    render(
      <SyncProvider
        workspace="acme"
        identify={async () => {
          await waitFor(() => expect(opened).toEqual([ana]));
          answered = true;
          return ana;
        }}
        open={async (...args) => {
          const copy = await open(...args);
          await gate;
          return copy;
        }}
        environment={manualEnvironment()}
        navigate={navigate}
      >
        <Probe />
      </SyncProvider>,
    );
    await waitFor(() => expect(answered).toBe(true));
    await sleep(20);
    await seed(BEN);
    writeIdentityHint('acme', ben);
    release();

    await waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/'));
    expect(await databases()).toEqual([`${ANA}:${WORKSPACE}`, `${BEN}:${WORKSPACE}`].sort());
    expect(hint('acme')).toContain(BEN);
  });

  it('tells a person of changes of theirs that were deleted unsent', async () => {
    await seed(ANA, OTHER_WORKSPACE);

    renderProvider(async () => ana);

    await waitFor(() => expect(getToasts().map((entry) => entry.text)).toEqual([discardedText(1)]));
    clearToasts();
  });
});

describe('another tab learns who is signed in', () => {
  const otherTabWrites = (value: SyncIdentity | null) => {
    if (value) writeIdentityHint('acme', value);
    else localStorage.removeItem('thrustq:workspace:acme');
    window.dispatchEvent(new StorageEvent('storage', { key: 'thrustq:workspace:acme', newValue: hint('acme') }));
  };

  it.each([
    ['someone else', ben],
    ['nobody', null],
  ])('closes its copy and loads the page again when that is %s', async (_, value) => {
    renderProvider(async () => ana);
    await waitFor(() => expect(probe()).toBe(`${ANA} syncing`));

    otherTabWrites(value);

    await waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/'));
    expect(stopped).toEqual([ana]);
    expect(probe()).toBe('nobody no engine');
  });

  it('asks what is open to keep itself before it loads the page again', async () => {
    renderProvider(async () => ana);
    await waitFor(() => expect(probe()).toBe(`${ANA} syncing`));
    const steps: string[] = [];
    window.addEventListener(KEEP_FORMS_EVENT, () => steps.push('keep'), { once: true });
    navigate.mockImplementationOnce(() => steps.push('load'));

    otherTabWrites(null);

    await waitFor(() => expect(steps).toEqual(['keep', 'load']));
  });

  it('carries on when that is the same person', async () => {
    renderProvider(async () => ana);
    await waitFor(() => expect(probe()).toBe(`${ANA} syncing`));

    otherTabWrites(ana);
    await sleep(50);

    expect(navigate).not.toHaveBeenCalled();
    expect(probe()).toBe(`${ANA} syncing`);
  });
});

describe('the sync requests', () => {
  it('name the person the copy belongs to', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(never);
    vi.stubGlobal('fetch', fetch);
    await seed(ANA);
    const copy = await openWorkspaceSync(ana, new Store(), {
      environment: manualEnvironment(),
      lock: (_name, run) => run(),
    });
    copy.start();
    void copy.engine.pull();

    await waitFor(() => expect(fetch.mock.calls.map(([url]) => url).sort()).toContain('/api/sync/push'));
    for (const [, init] of fetch.mock.calls) {
      expect(init?.headers).toHaveProperty('x-thrustq-user', ANA);
    }
    copy.stop();
  });
});
