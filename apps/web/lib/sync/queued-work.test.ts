// Queued work survives rejections, errors and conflicts (#578). Each test is a person's sequence against the model
// server that used to drop a change or leave it stuck.
import type { PushRequest } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/error';
import { prepareSignOut } from '../auth/sign-out';
import {
  type DescriptionDraft,
  LOCAL_SCHEMA_VERSION,
  type LocalDatabase,
  openLocalDatabase,
  readQueue,
  uuid7,
  writePushHold,
} from '../local-db';
import { ANA, id, memoryStorage, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { rowTopic } from '../store/indexes';
import { Store } from '../store/store';
import { SyncEngine, type SyncEngineOptions } from './engine';
import { type ManualEnvironment, manualEnvironment } from './environment';
import { processLock } from './lock';
import { ModelServer } from './model-server';
import type { Rollback } from './rollbacks';

const ISSUE = id('d1');

type Tab = { db: LocalDatabase; store: Store; engine: SyncEngine; environment: ManualEnvironment };

let server: ModelServer;
let tabs: Tab[] = [];
let rollbacks: Rollback[] = [];
let pushes: PushRequest[] = [];
/** The clock of the retry times. */
let time = 0;

beforeEach(() => {
  useFreshIndexedDb();
  vi.stubGlobal('localStorage', memoryStorage());
  server = new ModelServer();
  server.edit('issue.create', { id: ISSUE, project_id: WEB, title: 'Seed' });
  rollbacks = [];
  pushes = [];
  time = Date.UTC(2026, 11, 8, 10, 0, 0);
});

afterEach(() => {
  for (const tab of [...tabs]) close(tab);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function openTab(options: Partial<SyncEngineOptions> = {}): Promise<Tab> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const environment = manualEnvironment();
  const engine = new SyncEngine({
    db,
    store,
    userId: ANA,
    workspaceId: WORKSPACE,
    send: async (request) => {
      pushes.push(request);
      return server.push(request);
    },
    sendPull: async (request) => server.pull(request),
    lock: processLock,
    pushDelay: null,
    environment,
    now: () => time,
    random: () => 0,
    onRollback: (more) => rollbacks.push(...more),
    ...options,
  });
  await engine.load();
  const tab = { db, store, engine, environment };
  tabs.push(tab);
  return tab;
}

function close(tab: Tab): void {
  tab.engine.close();
  tab.db.close();
  tabs = tabs.filter((other) => other !== tab);
}

async function syncedTab(options: Partial<SyncEngineOptions> = {}): Promise<Tab> {
  const tab = await openTab(options);
  expect(await tab.engine.pull()).toMatchObject({ status: 'pulled' });
  return tab;
}

const issue = (issueId = ISSUE) => server.visibleRows().get('issue')?.get(issueId);
const comments = () => [...(server.visibleRows().get('comment')?.values() ?? [])];
const pending = async (tab: Tab) => (await readQueue(tab.db)).filter((entry) => entry.state === 'pending');
const save = (tab: Tab, description: string, base_version: number) =>
  tab.engine.mutate('issue.set_description', { issue_id: ISSUE, description, base_version });
const benWrites = (description: string) =>
  server.edit('issue.set_description', { issue_id: ISSUE, description, base_version: 0 });
const outage = () => new Error('The connection dropped');

describe('a rejected push without a confirmed copy', () => {
  async function workOffline(tab: Tab): Promise<string> {
    await save(tab, 'first', 0);
    await save(tab, 'first, and more', 1);
    await tab.engine.mutate('comment.create', { id: uuid7(), issue_id: ISSUE, body: 'A long comment' });
    await tab.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    const created = uuid7();
    await tab.engine.mutate('issue.create', { id: created, project_id: WEB, title: 'Written on the train' });
    benWrites("Ben's text");
    return created;
  }

  async function expectOnlyTheSaveRolledBack(tab: Tab, created: string): Promise<void> {
    expect(rollbacks.map((rollback) => [rollback.name, rollback.reason.kind])).toEqual([
      ['issue.set_description', 'rejected'],
    ]);
    expect(comments()).toHaveLength(1);
    expect(issue()?.status).toBe('done');
    expect(issue(created)).toBeDefined();
    expect(tab.engine.getDraft(ISSUE)?.text).toBe('first, and more');
    expect(await pending(tab)).toEqual([]);
  }

  it('removes only the rejected entry after a schema update', async () => {
    const first = await syncedTab();
    const created = await workOffline(first);
    const meta = await first.db.meta.get('sync');
    if (!meta) throw new Error('No sync state');
    await first.db.meta.put({ ...meta, schema_version: LOCAL_SCHEMA_VERSION - 1 });
    close(first);

    const tab = await openTab();
    await tab.engine.push();
    await expectOnlyTheSaveRolledBack(tab, created);
  });

  it('removes only the rejected entry after a reset whose full pull failed', async () => {
    let answers = 0;
    const tab = await openTab({
      sendPull: async (request) => {
        answers++;
        if (answers === 2) return { type: 'reset', reason: 'cursor_ahead' };
        if (answers === 3) throw outage();
        return server.pull(request);
      },
    });
    await tab.engine.pull();
    const created = await workOffline(tab);
    await tab.engine.pull();
    time += 120_000;
    await tab.engine.push();
    await expectOnlyTheSaveRolledBack(tab, created);
  });
});

describe('nothing is pushed before the retry time', () => {
  it('spaces the five errors by the backoff, whatever asks for a push, also from another tab and after a reload', async () => {
    const tab = await syncedTab();
    const other = await openTab();
    const { settled } = await save(tab, 'An hour of writing', 0);
    let attempts = 0;
    for (const wait of [1_000, 2_000, 4_000, 8_000]) {
      server.failNext = 1;
      expect(await tab.engine.push()).toMatchObject({ status: 'retry' });
      attempts++;
      time += wait - 1;
      await tab.engine.mutate('issue.set_priority', { issue_id: ISSUE, priority: 'high' });
      expect(await tab.engine.push()).toMatchObject({ status: 'waiting', retryAt: time + 1 });
      expect(await other.engine.push()).toMatchObject({ status: 'waiting' });
      const reloaded = await openTab();
      expect(await reloaded.engine.push()).toMatchObject({ status: 'waiting' });
      close(reloaded);
      expect(pushes).toHaveLength(attempts);
      time += 1;
    }
    server.failNext = 1;
    await tab.engine.push();
    await expect(settled).resolves.toEqual({ status: 'dropped' });
  });

  it('waits for the Retry-After of a 429, also when the connection comes back', async () => {
    let limited = false;
    let sent = 0;
    const tab = await syncedTab({
      send: async (request) => {
        sent++;
        if (limited) {
          throw new ApiRequestError('Too many requests', { code: 'rate_limited', status: 429, retryAfterSeconds: 60 });
        }
        return server.push(request);
      },
    });
    tab.engine.start();
    await vi.waitFor(() => expect(tab.engine.getStatus().state).toBe('idle'));
    limited = true;
    await tab.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'One' });
    expect(await tab.engine.push()).toMatchObject({ status: 'failed' });
    limited = false;

    time += 59_999;
    tab.environment.goOffline();
    tab.environment.goOnline();
    await tab.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Two' });
    expect(await tab.engine.push()).toMatchObject({ status: 'waiting' });
    expect(sent).toBe(1);
    time += 1;
    expect(await tab.engine.push()).toMatchObject({ status: 'pushed' });
    expect(issue()?.title).toBe('Two');
  });

  it('keeps the whole wait after an error result, however often the connection comes back', async () => {
    const tab = await syncedTab();
    tab.engine.start();
    await vi.waitFor(() => expect(tab.engine.getStatus().state).toBe('idle'));
    const { settled } = await save(tab, 'An hour of writing', 0);
    server.failNext = 5;
    let attempts = 0;
    for (const wait of [1_000, 2_000, 4_000, 8_000]) {
      expect(await tab.engine.push()).toMatchObject({ status: 'retry' });
      attempts++;
      time += 10;
      tab.environment.goOffline();
      tab.environment.goOnline();
      expect(await tab.engine.push()).toMatchObject({ status: 'waiting', retryAt: time - 10 + wait });
      expect(pushes).toHaveLength(attempts);
      time += wait - 10;
    }
    await tab.engine.push();
    await expect(settled).resolves.toEqual({ status: 'dropped' });
  });

  it('keeps the longer Retry-After of a push when a pull is told a shorter one', async () => {
    const limited = (retryAfterSeconds: number) =>
      new ApiRequestError('Too many requests', { code: 'rate_limited', status: 429, retryAfterSeconds });
    let limit = false;
    const tab = await syncedTab({
      send: async (request) => {
        if (limit) throw limited(60);
        return server.push(request);
      },
      sendPull: async (request) => {
        if (limit) throw limited(5);
        return server.pull(request);
      },
    });
    tab.engine.start();
    await vi.waitFor(() => expect(tab.engine.getStatus().state).toBe('idle'));
    limit = true;
    await tab.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Held' });
    const retryAt = time + 60_000;
    expect(await tab.engine.push()).toMatchObject({ status: 'failed' });
    await tab.engine.pull();
    limit = false;

    time += 7_000;
    tab.environment.goOffline();
    tab.environment.goOnline();
    expect(await tab.engine.push()).toMatchObject({ status: 'waiting', retryAt });
  });

  it('keeps to the retry time across an app update', async () => {
    const first = await syncedTab({
      send: async () => {
        throw new ApiRequestError('Unwell', { code: 'rate_limited', status: 503, retryAfterSeconds: 60 });
      },
    });
    await first.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Held' });
    await first.engine.push();
    const meta = await first.db.meta.get('sync');
    if (!meta) throw new Error('No sync state');
    await first.db.meta.put({ ...meta, schema_version: LOCAL_SCHEMA_VERSION - 1 });
    close(first);

    const tab = await openTab();
    expect(await tab.engine.push()).toMatchObject({ status: 'waiting' });
    expect(pushes).toEqual([]);
  });

  it('sends at sign-out although the backoff of a failed request ends after the flush', async () => {
    const tab = await syncedTab();
    // Sign-out's deadline is on the real clock.
    time = Date.now();
    await tab.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Before I go' });
    await writePushHold(tab.db, { at: time, until: time + 60_000, failures: 6, firm_until: 0 });
    time += 1;
    const count = async () => (await pending(tab)).length;
    expect(await prepareSignOut(tab.engine, { online: () => true, count })).toBe(0);
    expect(issue()?.title).toBe('Before I go');
  });

  it('keeps to a Retry-After at sign-out', async () => {
    const tab = await syncedTab();
    // Sign-out's deadline is on the real clock.
    time = Date.now();
    await tab.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Told to wait' });
    await writePushHold(tab.db, { at: time, until: time + 60_000, failures: 1, firm_until: time + 60_000 });
    time += 1;
    const count = async () => (await pending(tab)).length;
    expect(await prepareSignOut(tab.engine, { online: () => true, count })).toBe(1);
    expect(pushes).toEqual([]);
  });

  it('waits for the Retry-After a pull was answered too', async () => {
    let limited = false;
    const tab = await syncedTab({
      sendPull: async (request) => {
        if (limited) {
          throw new ApiRequestError('Too many requests', { code: 'rate_limited', status: 429, retryAfterSeconds: 30 });
        }
        return server.pull(request);
      },
    });
    limited = true;
    await tab.engine.pull();
    await tab.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Later' });
    expect(await tab.engine.push()).toMatchObject({ status: 'waiting' });
    expect(pushes).toEqual([]);
  });

  it('sends at once when the connection comes back after a failure', async () => {
    let down = true;
    const tab = await syncedTab({
      send: async (request) => {
        if (down) throw outage();
        return server.push(request);
      },
    });
    tab.engine.start();
    await tab.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Back' });
    await tab.engine.push();
    down = false;
    time += 1;
    tab.environment.goOffline();
    tab.environment.goOnline();
    await vi.waitFor(() => expect(issue()?.title).toBe('Back'));
  });
});

describe('a push that failed is retried though pulls succeed', () => {
  it('sends the change without the person doing anything', async () => {
    let down = false;
    const tab = await syncedTab({
      send: async (request) => {
        if (down) throw outage();
        return server.push(request);
      },
      sendPull: async (request) => {
        if (down) throw outage();
        return server.pull(request);
      },
    });
    tab.engine.start();
    await vi.waitFor(() => expect(tab.engine.getStatus().state).toBe('idle'));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    down = true;
    // The pull of the timer fails first, so its retry is waiting when the push fails.
    await tab.engine.pull();
    await tab.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Unsent' });
    await tab.engine.push();
    down = false;
    await tab.engine.pull();
    expect(tab.engine.getStatus().state).toBe('error');

    time += 2_000;
    await vi.advanceTimersByTimeAsync(2_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(issue()?.title).toBe('Unsent'));
    await vi.waitFor(() => expect(tab.engine.getStatus().state).toBe('idle'));
  });
});

describe('a batch that folds into a draft', () => {
  it('does not end the push: one push empties the queue', async () => {
    const tab = await syncedTab();
    benWrites('Ben');
    for (let version = 0; version < 205; version++) await save(tab, `v${version}`, version);
    await tab.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' });
    await tab.engine.push();
    expect(await pending(tab)).toEqual([]);
    expect(issue()?.status).toBe('done');
    expect(tab.engine.getDraft(ISSUE)?.text).toBe('v204');
  });
});

describe('a push answered 409', () => {
  it('stops sync at once, says so once and leaves the database to the caller', async () => {
    const conflict = () => new ApiRequestError('Another person', { code: 'conflict', status: 409 });
    const onConflict = vi.fn();
    let sent = 0;
    const tab = await syncedTab({
      onConflict,
      send: async () => {
        sent++;
        throw conflict();
      },
    });
    tab.engine.start();
    await vi.waitFor(() => expect(tab.engine.getStatus().state).toBe('idle'));
    await tab.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Mine' });
    await tab.engine.push();
    await vi.waitFor(() => expect(tab.engine.getStatus().stopped).toBe('conflict'));
    time += 600_000;
    tab.environment.wake();
    await tab.engine.push();
    expect(sent).toBe(1);
    expect(onConflict.mock.calls).toEqual([[pushes[0]?.client_id ?? (await tab.db.meta.get('sync'))?.client_id]]);
    expect(await pending(tab)).toHaveLength(1);
  });
});

describe('description drafts are shared between tabs', () => {
  /** `typed` wrote the text, the other tab's push got the refusal. */
  async function refusedElsewhere() {
    const typed = await syncedTab();
    const pushing = await syncedTab();
    benWrites("Ben's text");
    await save(typed, 'My three paragraphs', 0);
    await pushing.engine.push();
    return { typed, pushing };
  }

  it('shows a tab the draft before the text that refused it, and every edit after', async () => {
    const { typed, pushing } = await refusedElsewhere();
    let shown: string | undefined;
    const notify = () => {
      if (typed.store.row('issue', ISSUE)?.description === "Ben's text") {
        shown ??= typed.engine.getDraft(ISSUE)?.text ?? 'no draft';
      }
    };
    typed.store.watch({ notify }, [rowTopic('issue', ISSUE)]);
    await typed.engine.pull();
    expect(shown).toBe('My three paragraphs');

    await pushing.engine.editDraft(ISSUE, 'Edited elsewhere');
    await vi.waitFor(() => expect(typed.engine.getDraft(ISSUE)?.text).toBe('Edited elsewhere'));
  });

  /** Stores a draft behind Dexie's back: the notice of another tab's write has not arrived yet. */
  async function storeUnannounced(db: LocalDatabase, draft: DescriptionDraft): Promise<void> {
    const connection = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(db.name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = connection.transaction('drafts', 'readwrite');
      transaction.objectStore('drafts').put(draft);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    connection.close();
  }

  it('reads the drafts before it shows what a pull brought, even without a notice', async () => {
    const tab = await syncedTab();
    await storeUnannounced(tab.db, {
      issue_id: ISSUE,
      text: 'Refused elsewhere',
      base_version: 0,
      server_version: 1,
      source: 'rejected',
      updated_at: '2026-12-08T10:00:00.000Z',
    });
    benWrites("Ben's text");
    expect(tab.engine.getDraft(ISSUE)).toBeUndefined();
    await tab.engine.pull();
    expect(tab.engine.getDraft(ISSUE)?.text).toBe('Refused elsewhere');
  });

  it("reads the drafts before it shows what another tab's pull brought, when that tab queues a change", async () => {
    const tab = await syncedTab();
    const other = await openTab();
    await storeUnannounced(tab.db, {
      issue_id: ISSUE,
      text: 'Refused elsewhere',
      base_version: 0,
      server_version: 1,
      source: 'rejected',
      updated_at: '2026-12-08T10:00:00.000Z',
    });
    benWrites("Ben's text");
    await other.engine.pull();
    expect(tab.engine.getDraft(ISSUE)).toBeUndefined();
    await tab.engine.refreshQueue();
    expect(tab.store.row('issue', ISSUE)?.description).toBe("Ben's text");
    expect(tab.engine.getDraft(ISSUE)?.text).toBe('Refused elsewhere');
  });

  it('drops a discarded draft in every tab', async () => {
    const { typed, pushing } = await refusedElsewhere();
    const third = await openTab();
    await vi.waitFor(() => expect(typed.engine.getDraft(ISSUE)).toBeDefined());
    await pushing.engine.discardDraft(ISSUE);
    await vi.waitFor(() => expect(typed.engine.getDraft(ISSUE)).toBeUndefined());
    await vi.waitFor(() => expect(third.engine.getDraft(ISSUE)).toBeUndefined());
  });

  it('sends nothing with "use mine" for a draft another tab just discarded', async () => {
    const { typed, pushing } = await refusedElsewhere();
    await vi.waitFor(() => expect(typed.engine.getDraft(ISSUE)).toBeDefined());
    await typed.engine.pull();
    // Before this tab hears of it.
    const discarded = pushing.engine.discardDraft(ISSUE);
    const sent = typed.engine.sendDraft(ISSUE, 1);
    await discarded;
    expect(await sent).toBeNull();
    expect(await pending(typed)).toEqual([]);
    expect(typed.store.row('issue', ISSUE)?.description).toBe("Ben's text");
    expect(typed.engine.getDraft(ISSUE)).toBeUndefined();
    await typed.engine.push();
    expect(issue()?.description).toBe("Ben's text");
  });
});

describe('a tab of a rolled back build left open across the roll forward (#601)', () => {
  /** What the newer build's page does as it opens the database: no `versionchange`, the version does not move. */
  async function takeOver(tab: Tab): Promise<void> {
    const meta = await tab.db.meta.get('sync');
    if (!meta) throw new Error('No sync state');
    await tab.db.meta.put({ ...meta, schema_version: LOCAL_SCHEMA_VERSION + 1, cursor: null });
    await tab.db.issue.clear();
  }

  it.each(['changes', 'reset'] as const)('writes nothing into the newer copy, for a %s answer', async (answer) => {
    const onCopyTaken = vi.fn();
    const onPull = vi.fn();
    let reset = false;
    const tab = await syncedTab({
      onCopyTaken,
      onPull,
      sendPull: async (request) => (reset ? { type: 'reset', reason: 'cursor_expired' } : server.pull(request)),
    });
    await takeOver(tab);
    benWrites("Ben's text");
    reset = answer === 'reset';

    expect(await tab.engine.pull()).toEqual({ status: 'closed' });
    expect(onCopyTaken).toHaveBeenCalledOnce();
    expect(await tab.db.issue.count()).toBe(0);
    expect((await tab.db.meta.get('sync'))?.schema_version).toBe(LOCAL_SCHEMA_VERSION + 1);
  });
});
