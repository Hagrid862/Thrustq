import { type MutationResultEntry, type PushRequest, pushRequestSchema, type SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPullChanges, type LocalDatabase, openLocalDatabase, readDraft, readQueue } from '../local-db';
import { ANA, BEN, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { Store } from '../store/store';
import { SyncEngine } from './engine';
import { manualEnvironment } from './environment';
import { processLock } from './lock';
import { type Rollback, rollbackNotices } from './rollbacks';
import { fakePulls, hurriedClock } from './testing';

const ISSUE = id('d1');

/**
 * The server's side of `issue.set_description` (ADR 0002, Conflicts), shared by every client: the description and its
 * version, a save against another version is refused `description_conflict`, a save of the same text only answers.
 */
function descriptionServer() {
  const state = { description: '', version: 0 };
  const sent: { client: string; name: string; args: Record<string, unknown> }[] = [];
  /** Every request, as the saves it held (`base_version`), to see what was sent together. */
  const requests: number[][] = [];
  return {
    state,
    sent,
    requests,
    /** Someone who is not a client here changes the description (an edit by another person). */
    edit(description: string) {
      state.description = description;
      state.version++;
    },
    send: async (body: PushRequest) => {
      const request = pushRequestSchema.parse(body);
      requests.push(request.mutations.map((mutation) => Number(mutation.args.base_version ?? -1)));
      const results = request.mutations.map((mutation): MutationResultEntry => {
        sent.push({ client: request.client_id, name: mutation.name, args: mutation.args });
        if (mutation.name !== 'issue.set_description') {
          return { mutation_id: mutation.mutation_id, status: 'applied', result: {} };
        }
        const { base_version, description } = mutation.args as { base_version: number; description: string };
        if (base_version !== state.version) {
          return {
            mutation_id: mutation.mutation_id,
            status: 'rejected',
            code: 'description_conflict',
            message: 'The description changed since it was loaded',
            details: { current_version: state.version },
          };
        }
        if (description !== state.description) {
          state.description = description;
          state.version++;
        }
        return {
          mutation_id: mutation.mutation_id,
          status: 'applied',
          result: { description_version: state.version },
        };
      });
      return { type: 'results', results };
    },
  };
}

type Server = ReturnType<typeof descriptionServer>;
type Client = { db: LocalDatabase; store: Store; engine: SyncEngine; rollbacks: Rollback[][] };
let clients: Client[] = [];

/** One person's browser: its own local database, store and engine, against the shared server. */
async function openClient(
  server: Server,
  userId: string,
  pulls = fakePulls(),
  options: { offline?: () => boolean } = {},
): Promise<Client & { pulls: ReturnType<typeof fakePulls> }> {
  const { db } = await openLocalDatabase(userId, WORKSPACE);
  const store = new Store();
  const rollbacks: Rollback[][] = [];
  const engine = new SyncEngine({
    db,
    store,
    now: hurriedClock(),
    userId,
    workspaceId: WORKSPACE,
    send: async (request) => {
      if (options.offline?.()) throw new Error('The connection dropped');
      return server.send(request);
    },
    sendPull: (request, signal) => pulls.send(request, signal),
    lock: processLock,
    pushDelay: null,
    environment: manualEnvironment(),
    onRollback: (batch) => rollbacks.push(batch),
  });
  await engine.load();
  const client = { db, store, engine, rollbacks, pulls };
  clients.push(client);
  return client;
}

const issueRow = (description: string, version: number): SyncRow<'issue'> => ({
  ...rows.issue(ISSUE, WEB, 1),
  description,
  description_version: version,
});

/** A pull answer that brings the issue as the server has it. */
const pullIssue = (server: Server, cursor: string) =>
  pull(cursor, [upsert('issue', issueRow(server.state.description, server.state.version))]);

/** Both people have the issue and the project in their copy, at the version the server has. */
async function seed(userId: string, server: Server): Promise<void> {
  const { db } = await openLocalDatabase(userId, WORKSPACE);
  await applyPullChanges(
    db,
    pull('1', [upsert('project', rows.project(WEB, 'WEB')), upsert('issue', issueRow('', server.state.version))]),
    { resultMarkAtSend: 0 },
  );
  db.close();
}

describe('the description draft', () => {
  let server: Server;
  beforeEach(async () => {
    useFreshIndexedDb();
    server = descriptionServer();
    clients = [];
    await seed(ANA, server);
    await seed(BEN, server);
  });
  afterEach(() => {
    for (const client of clients) {
      client.engine.close();
      client.db.close();
    }
  });

  it('keeps the text of a save the server refused, with two clients', async () => {
    const ana = await openClient(server, ANA);
    const ben = await openClient(server, BEN);

    // Both start from version 0. Ben saves first.
    await ben.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'Ben’s text', base_version: 0 });
    await ben.engine.push();
    expect(server.state).toEqual({ description: 'Ben’s text', version: 1 });
    expect(ben.engine.getDraft(ISSUE)).toBeUndefined();

    // Ana typed against version 0 and saves second: refused.
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'Ana’s text', base_version: 0 });
    await ana.engine.push();

    expect(server.state).toEqual({ description: 'Ben’s text', version: 1 });
    expect(ana.engine.getDraft(ISSUE)).toMatchObject({
      issue_id: ISSUE,
      text: 'Ana’s text',
      base_version: 0,
      server_version: 1,
      source: 'rejected',
    });
    // The queue has nothing left to send, and the page shows what the server has (nothing of Ana's saved text).
    expect(await readQueue(ana.db)).toEqual([]);
    expect(ana.store.row('issue', ISSUE)?.description).toBe('');
    expect(rollbackNotices(ana.rollbacks.flat())).toEqual([
      'Couldn’t save WEB-1: the description changed meanwhile. Your text is kept as a draft.',
    ]);
  });

  it('writes the draft before the page shows the rolled-back text', async () => {
    const ana = await openClient(server, ANA);
    server.edit('Ben’s text');
    const seen: (string | undefined)[] = [];
    ana.engine.subscribeDrafts(() => seen.push(ana.engine.getDraft(ISSUE)?.text));
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'Ana’s text', base_version: 0 });
    await ana.engine.push();
    // On disk by the time the push is answered, so a reload at any later moment finds it.
    expect(await readDraft(ana.db, ISSUE)).toMatchObject({ text: 'Ana’s text' });
    expect(seen).toEqual(['Ana’s text']);
  });

  it('never loses the text when the draft cannot be written: the refusal is stored with it or not at all', async () => {
    const ana = await openClient(server, ANA);
    server.edit('Ben’s text');
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'Ana’s text', base_version: 0 });
    const put = vi.spyOn(ana.db.drafts, 'put').mockRejectedValueOnce(new Error('Quota exceeded'));
    expect(await ana.engine.push()).toMatchObject({ status: 'failed' });
    // The entry is still in the queue, so nothing is lost; the push is tried again.
    expect(await readQueue(ana.db)).toHaveLength(1);
    expect(ana.engine.getDraft(ISSUE)).toBeUndefined();
    put.mockRestore();
    await ana.engine.push();
    expect(await readQueue(ana.db)).toEqual([]);
    expect(ana.engine.getDraft(ISSUE)).toMatchObject({ text: 'Ana’s text' });
  });

  it('survives a reload', async () => {
    const ana = await openClient(server, ANA);
    server.edit('Ben’s text');
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'Ana’s text', base_version: 0 });
    await ana.engine.push();
    ana.engine.close();
    ana.db.close();
    clients = [];

    const reloaded = await openClient(server, ANA);
    expect(reloaded.engine.getDraft(ISSUE)).toMatchObject({ text: 'Ana’s text', server_version: 1 });
  });

  it('never sends a save queued behind a refused one: it folds into the draft, newest text first', async () => {
    const ana = await openClient(server, ANA);
    // Ben changed the description once (version 1). Ana kept typing against version 0: two saves, the second one
    // against the version the first would have made, which is exactly the version the server has now.
    server.edit('Ben’s text');
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'one', base_version: 0 });
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'one two', base_version: 1 });
    await ana.engine.push();

    // Sent apart: the second would have been applied (base 1 is the server's version) and replaced Ben's text.
    expect(server.requests).toEqual([[0]]);
    expect(server.state).toEqual({ description: 'Ben’s text', version: 1 });
    expect(ana.engine.getDraft(ISSUE)).toMatchObject({ text: 'one two', base_version: 0, source: 'rejected' });
    expect(await readQueue(ana.db)).toEqual([]);
    expect(ana.store.row('issue', ISSUE)?.description).toBe('');
  });

  it('keeps what the person wrote in the draft over a save queued before they did', async () => {
    const ana = await openClient(server, ANA);
    server.edit('Ben’s text');
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'one', base_version: 0 });
    await ana.engine.push();
    await ana.engine.editDraft(ISSUE, 'one, rewritten');
    // A save made before the refusal arrives late (another tab, a timer): it must not replace what they wrote since.
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'older', base_version: 1 });
    await ana.engine.push();

    expect(server.requests).toEqual([[0]]);
    expect(ana.engine.getDraft(ISSUE)).toMatchObject({ text: 'one, rewritten', source: 'edited' });
    expect(await readDraft(ana.db, ISSUE)).toMatchObject({ text: 'one, rewritten', source: 'edited' });
    expect(await readQueue(ana.db)).toEqual([]);
  });

  /** What a description field saves: the text, and the text it was typed on top of. */
  const typed = (tab: Client, text: string, over: string, base: number) =>
    tab.engine.mutate('issue.set_description', { issue_id: ISSUE, description: text, base_version: base }, { over });
  const PARAGRAPHS = 'First paragraph.\n\nSecond paragraph.\n\nThird paragraph.';

  it('keeps both texts when a second tab saved without having seen the refused one', async () => {
    server.edit('Ben’s text');
    const first = await openClient(server, ANA);
    const second = await openClient(server, ANA);
    await typed(first, PARAGRAPHS, '', 0);
    await typed(second, 'One line.', '', 0);
    await first.engine.push();

    expect(first.engine.getDraft(ISSUE)).toMatchObject({ text: `${PARAGRAPHS}\n\nOne line.`, source: 'rejected' });
    expect(await readQueue(first.db)).toEqual([]);
  });

  it('lets each tab’s later saves replace only its own text', async () => {
    server.edit('Ben’s text');
    const first = await openClient(server, ANA);
    const second = await openClient(server, ANA);
    await typed(first, 'Mine', '', 0);
    await typed(second, 'Other', '', 0);
    await typed(second, 'Other, rewritten', 'Other', 1);
    // A deletion, not an addition: still a continuation.
    await typed(first, 'Min', 'Mine', 1);
    await first.engine.push();

    expect(first.engine.getDraft(ISSUE)?.text).toBe('Min\n\nOther, rewritten');
  });

  it('keeps the refused text when a field that never saw the draft is saved into it', async () => {
    server.edit('Ben’s text');
    const tab = await openClient(server, ANA);
    await typed(tab, PARAGRAPHS, '', 0);
    await tab.engine.push();

    // The other tab's field was typed in before the draft reached it: it hands over what it typed on an empty text.
    await tab.engine.editDraft(ISSUE, 'One line.', '');
    expect(tab.engine.getDraft(ISSUE)).toMatchObject({ text: `${PARAGRAPHS}\n\nOne line.`, source: 'edited' });
    // It types on: only its own line changes.
    await tab.engine.editDraft(ISSUE, 'One line, longer.', 'One line.');
    expect((await readDraft(tab.db, ISSUE))?.text).toBe(`${PARAGRAPHS}\n\nOne line, longer.`);
    // Typed on the whole draft, the person having seen both: it is what they wrote, nothing added.
    await tab.engine.editDraft(ISSUE, 'All in one.', `${PARAGRAPHS}\n\nOne line, longer.`);
    expect(tab.engine.getDraft(ISSUE)?.text).toBe('All in one.');
  });

  it('adds a save that never saw it to a draft the person has edited since', async () => {
    server.edit('Ben’s text');
    const tab = await openClient(server, ANA);
    await typed(tab, 'Mine', '', 0);
    await tab.engine.push();
    await tab.engine.editDraft(ISSUE, 'Mine, edited', 'Mine');
    await typed(tab, 'Typed elsewhere', '', 0);
    await tab.engine.push();

    expect(tab.engine.getDraft(ISSUE)).toMatchObject({ text: 'Mine, edited\n\nTyped elsewhere', source: 'edited' });
  });

  it('adds "Use mine" beside a text another tab’s refused save left', async () => {
    server.edit('Ben’s text');
    const first = await openClient(server, ANA);
    const second = await openClient(server, ANA);
    await typed(first, 'Chosen', '', 0);
    await first.engine.push();
    // Queued ahead of "Use mine" by a tab that had not seen the draft, and refused.
    await typed(second, 'Other', '', 0);
    await first.engine.sendDraft(ISSUE, 1);
    await first.engine.push();

    expect(first.engine.getDraft(ISSUE)?.text).toBe('Other\n\nChosen');
  });

  it('sends two saves of one issue in separate requests, in order, when nobody interferes', async () => {
    const ana = await openClient(server, ANA);
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'one', base_version: 0 });
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'one two', base_version: 1 });
    await ana.engine.push();
    expect(server.requests).toEqual([[0], [1]]);
    expect(server.state).toEqual({ description: 'one two', version: 2 });
    expect(ana.engine.getDraft(ISSUE)).toBeUndefined();
  });

  it('keeps typing made offline and sends it, in order, when the connection is back', async () => {
    let offline = true;
    const ana = await openClient(server, ANA, fakePulls(), { offline: () => offline });
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'one', base_version: 0 });
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'one two', base_version: 1 });
    expect(await ana.engine.push()).toMatchObject({ status: 'failed' });
    expect(ana.store.row('issue', ISSUE)?.description).toBe('one two');
    expect(await readQueue(ana.db)).toHaveLength(2);

    // A reload while offline: the queue is the text.
    ana.engine.close();
    ana.db.close();
    clients = [];
    offline = false;
    const back = await openClient(server, ANA);
    expect(back.store.row('issue', ISSUE)?.description).toBe('one two');
    await back.engine.push();
    expect(server.state).toEqual({ description: 'one two', version: 2 });
  });

  it('turns the text into a draft when the save was queued offline and someone else got there first', async () => {
    let offline = true;
    const ana = await openClient(server, ANA, fakePulls(), { offline: () => offline });
    await ana.engine.mutate('issue.set_description', {
      issue_id: ISSUE,
      description: 'written offline',
      base_version: 0,
    });
    await ana.engine.push();
    server.edit('Ben’s text');
    offline = false;
    await ana.engine.push();
    expect(ana.engine.getDraft(ISSUE)).toMatchObject({ text: 'written offline', server_version: 1 });
    expect(server.state.description).toBe('Ben’s text');
  });

  it('Use mine queues the draft against the version given and removes the draft in the same step', async () => {
    const ana = await openClient(server, ANA, fakePulls());
    server.edit('Ben’s text');
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'Ana’s text', base_version: 0 });
    await ana.engine.push();
    ana.pulls.answer(pullIssue(server, '2'));
    await ana.engine.pull();
    expect(ana.store.row('issue', ISSUE)).toMatchObject({ description: 'Ben’s text', description_version: 1 });

    const handle = await ana.engine.sendDraft(ISSUE, 1);
    expect(handle).not.toBeNull();
    expect(ana.engine.getDraft(ISSUE)).toBeUndefined();
    expect(await readDraft(ana.db, ISSUE)).toBeUndefined();
    expect(await readQueue(ana.db)).toMatchObject([
      { name: 'issue.set_description', args: { description: 'Ana’s text', base_version: 1 } },
    ]);
    // The page shows the text at once, as a saved description.
    expect(ana.store.row('issue', ISSUE)?.description).toBe('Ana’s text');

    await ana.engine.push();
    expect(server.state).toEqual({ description: 'Ana’s text', version: 2 });
    expect(await handle?.settled).toMatchObject({ status: 'applied' });
  });

  it('makes a new draft when Use mine is refused again', async () => {
    const ana = await openClient(server, ANA);
    server.edit('Ben’s text');
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'Ana’s text', base_version: 0 });
    await ana.engine.push();
    await ana.engine.sendDraft(ISSUE, 1);
    server.edit('Ben again');
    await ana.engine.push();
    expect(ana.engine.getDraft(ISSUE)).toMatchObject({ text: 'Ana’s text', base_version: 1, server_version: 2 });
  });

  it('Discard removes the draft, in memory and on disk', async () => {
    const ana = await openClient(server, ANA);
    server.edit('Ben’s text');
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'Ana’s text', base_version: 0 });
    await ana.engine.push();
    await ana.engine.discardDraft(ISSUE);
    expect(ana.engine.getDraft(ISSUE)).toBeUndefined();
    expect(await readDraft(ana.db, ISSUE)).toBeUndefined();
  });

  it('keeps nothing for a save refused for another reason', async () => {
    const ana = await openClient(server, ANA);
    const refusing = {
      ...server,
      send: async (body: PushRequest) => ({
        type: 'results' as const,
        results: body.mutations.map(
          (mutation): MutationResultEntry => ({
            mutation_id: mutation.mutation_id,
            status: 'rejected',
            code: 'forbidden',
            message: 'No',
          }),
        ),
      }),
    };
    ana.engine.close();
    ana.db.close();
    clients = [];
    const other = await openClient(refusing, ANA);
    await other.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'text', base_version: 0 });
    await other.engine.push();
    expect(other.engine.getDraft(ISSUE)).toBeUndefined();
    expect(await other.db.drafts.count()).toBe(0);
  });

  it('drops the draft of an issue a pull takes away', async () => {
    const ana = await openClient(server, ANA);
    server.edit('Ben’s text');
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'Ana’s text', base_version: 0 });
    await ana.engine.push();
    expect(ana.engine.getDraft(ISSUE)).toBeDefined();

    ana.pulls.answer(pull('2', [], { purge: { projects: [WEB] } }));
    await ana.engine.pull();
    expect(ana.engine.getDraft(ISSUE)).toBeUndefined();
    expect(await ana.db.drafts.count()).toBe(0);
  });

  it('does not touch the draft of an issue another person changes in the pull', async () => {
    const ana = await openClient(server, ANA);
    server.edit('Ben’s text');
    await ana.engine.mutate('issue.set_description', { issue_id: ISSUE, description: 'Ana’s text', base_version: 0 });
    await ana.engine.push();
    server.edit('Ben’s second text');
    ana.pulls.answer(pullIssue(server, '2'));
    await ana.engine.pull();
    expect(ana.engine.getDraft(ISSUE)).toMatchObject({ text: 'Ana’s text' });
    expect(ana.store.row('issue', ISSUE)).toMatchObject({ description: 'Ben’s second text', description_version: 2 });
  });
});
