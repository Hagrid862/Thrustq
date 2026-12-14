/**
 * The offline table of ADR 0002, left column ("Works offline (queued)"), one test per row, on a real engine over a
 * fake IndexedDB with the browser's connection going away (#201). The right column ("Needs a connection") is the
 * mutation registry's `online: true`, tested in `offline-table-online-only.test.ts` and, for the screens, in each
 * component's own test; the rule that all of them use the one guard is `connection-guard.source.test.ts`.
 */
import { type SyncChange, UNASSIGNED_ISSUE_NUMBER } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { filtersFromFields, matchesFilters } from '../filters/model';
import { issueKey } from '../issue/issue-key';
import { searchIssues } from '../issue/search';
import { applyPullChanges, type LocalDatabase, openLocalDatabase, readQueue, uuid7 } from '../local-db';
import { ANA, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { Query } from '../store';
import { Store } from '../store/store';
import { SyncEngine } from './engine';
import { type ManualEnvironment, manualEnvironment } from './environment';
import { processLock } from './lock';
import { type FakeServer, fakeServer } from './testing';

const ISSUE = id('d1');
const MARKER = id('e1');
const COMMENT = id('e2');

let open: { db: LocalDatabase; engine: SyncEngine }[] = [];

type Tab = {
  db: LocalDatabase;
  store: Store;
  engine: SyncEngine;
  environment: ManualEnvironment;
  /** What the server's next pulls bring: the rows the pushed changes created. */
  serverChanges: SyncChange[];
};

/** A tab that is offline from the start, with a push endpoint that, like the browser, fails while offline. */
async function offlineTab(server: FakeServer): Promise<Tab> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const environment = manualEnvironment();
  const serverChanges: SyncChange[] = [];
  const engine = new SyncEngine({
    db,
    store,
    userId: ANA,
    workspaceId: WORKSPACE,
    environment,
    send: async (request, signal) => {
      if (environment.offline) throw new Error('The connection dropped');
      return server.send(request, signal);
    },
    sendPull: async () => pull(String(2 + serverChanges.length), serverChanges),
    lock: processLock,
    pushDelay: null,
    pullInterval: 1e9,
    random: () => 0,
    onRollback: () => {},
  });
  await engine.load();
  open.push({ db, engine });
  engine.start();
  await until(() => engine.getStatus().state === 'idle');
  environment.goOffline();
  expect(engine.getStatus().state).toBe('offline');
  return { db, store, engine, environment, serverChanges };
}

async function seed(): Promise<void> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  await applyPullChanges(
    db,
    pull('1', [
      upsert('workspace', rows.workspace()),
      upsert('user', rows.user(ANA, 'Ana')),
      upsert('workspace_member', rows.workspaceMember(id('a9'), ANA, 'owner')),
      upsert('team', rows.team()),
      upsert('project', rows.project(WEB, 'WEB')),
      upsert('issue', { ...rows.issue(ISSUE, WEB, 1), title: 'Fix login on slow connections' }),
      upsert('assignment_marker', rows.marker(MARKER, ISSUE)),
      upsert('comment', rows.comment(COMMENT, ISSUE)),
    ]),
    { resultMarkAtSend: 0 },
  );
  db.close();
}

async function until(check: () => boolean, turns = 2000): Promise<void> {
  for (let i = 0; i < turns && !check(); i++) await new Promise((resolve) => setImmediate(resolve));
  if (!check()) throw new Error('Timed out');
}

/** Back online: the queue is pushed, each change once, and nothing is left. */
async function reconnect(tab: Tab, server: FakeServer, mutationIds: string[]): Promise<void> {
  tab.environment.goOnline();
  await until(() => tab.engine.getStatus().state === 'idle' && server.runs.size === mutationIds.length);
  expect(server.requests.flat().sort()).toEqual([...mutationIds].sort());
  for (const mutationId of mutationIds) expect(server.runs.get(mutationId)).toBe(1);
  expect(await readQueue(tab.db)).toEqual([]);
}

describe('ADR 0002 offline table: works offline (queued)', () => {
  let server: FakeServer;
  beforeEach(async () => {
    useFreshIndexedDb();
    server = fakeServer();
    await seed();
  });
  afterEach(() => {
    for (const { engine, db } of open) {
      engine.close();
      db.close();
    }
    open = [];
  });

  it('row 1: create an issue with a UUID v7, shown as WEB-? until it syncs', async () => {
    const tab = await offlineTab(server);
    const issueId = uuid7();
    const handle = await tab.engine.mutate('issue.create', { id: issueId, project_id: WEB, title: 'Dark mode' });

    const created = tab.store.row('issue', issueId);
    expect(created?.title).toBe('Dark mode');
    expect(created?.number).toBe(UNASSIGNED_ISSUE_NUMBER);
    expect(issueKey('WEB', created as NonNullable<typeof created>)).toBe('WEB-?');
    expect(issueId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
    expect(server.requests).toEqual([]);

    // The server numbers it; the pull after the push brings the row.
    tab.serverChanges.push(upsert('issue', { ...rows.issue(issueId, WEB, 1), title: 'Dark mode' }));
    await reconnect(tab, server, [handle.mutationId]);
    await expect(handle.settled).resolves.toMatchObject({ status: 'applied', result: { number: 1 } });
    const synced = tab.store.row('issue', issueId);
    expect(synced && issueKey('WEB', synced)).toBe('WEB-1');
  });

  it('row 2: edit title, description, status, priority and assignee; each is queued and synced once', async () => {
    const tab = await offlineTab(server);
    const handles = [
      await tab.engine.mutate('issue.set_title', { issue_id: ISSUE, title: 'Renamed' }),
      await tab.engine.mutate('issue.set_status', { issue_id: ISSUE, status: 'done' }),
      await tab.engine.mutate('issue.set_priority', { issue_id: ISSUE, priority: 'high' }),
      await tab.engine.mutate('issue.set_assignee', { issue_id: ISSUE, assignee_id: ANA }),
    ];
    expect(tab.store.row('issue', ISSUE)).toMatchObject({
      title: 'Renamed',
      status: 'done',
      priority: 'high',
      assignee_id: ANA,
    });
    expect(tab.engine.getStatus()).toMatchObject({ state: 'offline', pending: 4 });
    expect(server.requests).toEqual([]);

    await reconnect(
      tab,
      server,
      handles.map((handle) => handle.mutationId),
    );
  });

  it('row 3: add, edit and delete own comments', async () => {
    const tab = await offlineTab(server);
    const added = id('f2');
    const handles = [
      await tab.engine.mutate('comment.create', { id: added, issue_id: ISSUE, body: 'Written offline' }),
      await tab.engine.mutate('comment.edit', { comment_id: COMMENT, body: 'Edited offline' }),
      await tab.engine.mutate('comment.delete', { comment_id: COMMENT }),
    ];
    expect(tab.store.row('comment', added)?.body).toBe('Written offline');
    expect(tab.store.row('comment', COMMENT)).toBeUndefined();

    await reconnect(
      tab,
      server,
      handles.map((handle) => handle.mutationId),
    );
  });

  it('row 4: mark "new" markers as seen', async () => {
    const tab = await offlineTab(server);
    const handle = await tab.engine.mutate('assignment.mark_seen', { issue_id: ISSUE });
    expect(tab.store.row('assignment_marker', MARKER)?.assignment_seen_at).not.toBeNull();

    await reconnect(tab, server, [handle.mutationId]);
  });

  it('row 5: search and filters read the local copy, with no request', async () => {
    const tab = await offlineTab(server);
    const query = new Query(tab.store);
    expect(searchIssues(query, ANA, 'slow connections').map((hit) => hit.key)).toEqual(['WEB-1']);
    expect(searchIssues(query, ANA, 'WEB-1').map((hit) => hit.key)).toEqual(['WEB-1']);

    const issue = tab.store.row('issue', ISSUE) as NonNullable<ReturnType<typeof tab.store.row<'issue'>>>;
    const filters = filtersFromFields({ status: ['todo'], project: [WEB] });
    expect(matchesFilters(issue, filters, () => [])).toBe(true);
    expect(matchesFilters(issue, filtersFromFields({ status: ['done'], project: [WEB] }), () => [])).toBe(false);
    expect(server.requests).toEqual([]);
  });
});
