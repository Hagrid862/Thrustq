import { DOCUMENT_MAX_DEPTH, type MutationResultEntry, type PushRequest, pushRequestSchema } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyPullChanges, openLocalDatabase, readDraft, readQueue, uuid7 } from '../local-db';
import { ANA, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { Store } from '../store/store';
import { anchorsOf } from './dangling';
import { SyncEngine } from './engine';
import { manualEnvironment } from './environment';
import { processLock } from './lock';
import { fakePulls, hurriedClock } from './testing';

const DOC = id('d1');
const NOTE = id('d2');

/** The server's side of `document.set_content`: a save against another version is refused, nothing is written. */
function documentServer() {
  const state = { content: 'start', version: 0 };
  /** Every request, as the names and base versions it held. */
  const requests: [string, unknown][][] = [];
  return {
    state,
    requests,
    send: async (body: PushRequest) => {
      const request = pushRequestSchema.parse(body);
      requests.push(request.mutations.map((mutation) => [mutation.name, mutation.args.base_version]));
      const results = request.mutations.map((mutation): MutationResultEntry => {
        const { mutation_id, args } = mutation;
        if (args.base_version !== state.version) {
          return {
            mutation_id,
            status: 'rejected',
            code: 'description_conflict',
            message: 'The document changed',
            details: { current_version: state.version },
          };
        }
        state.content = args.content as string;
        state.version++;
        return { mutation_id, status: 'applied', result: { content_version: state.version } };
      });
      return { type: 'results', results };
    },
  };
}

describe('documents in the sync engine (#710)', () => {
  beforeEach(() => {
    useFreshIndexedDb();
  });
  let close: () => void = () => {};
  afterEach(() => close());

  async function open(server = documentServer()) {
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    await applyPullChanges(
      db,
      pull('1', [
        upsert('project', rows.project(WEB, 'WEB')),
        upsert('document', rows.document(DOC, { project_id: WEB, content: 'start' })),
        upsert('document_comment', rows.documentComment(NOTE, DOC)),
      ]),
      { resultMarkAtSend: 0 },
    );
    const store = new Store();
    const engine = new SyncEngine({
      db,
      store,
      now: hurriedClock(),
      userId: ANA,
      workspaceId: WORKSPACE,
      send: server.send,
      sendPull: (request, signal) => fakePulls().send(request, signal),
      lock: processLock,
      pushDelay: null,
      environment: manualEnvironment(),
    });
    await engine.load();
    close = () => {
      engine.close();
      db.close();
    };
    return { db, store, engine, server };
  }

  const save = (content: string, base: number) => ({ document_id: DOC, content, base_version: base });

  it('keeps a refused text as a draft, holds the saves typed after it, and sends it as a version of its own', async () => {
    const { db, engine, server } = await open();
    server.state.content = 'theirs';
    server.state.version = 1;
    await engine.mutate('document.set_content', save('mine', 0));
    await engine.mutate('document.set_content', save('mine and more', 1));

    await engine.push();

    // The second save was never sent: against version 1 it would have written over their text.
    expect(server.requests).toEqual([[['document.set_content', 0]]]);
    expect(server.state.content).toBe('theirs');
    expect(await readQueue(db)).toEqual([]);
    expect(await readDraft(db, DOC)).toMatchObject({ kind: 'document', server_version: 1 });
    expect((await readDraft(db, DOC))?.text).toContain('mine and more');

    await engine.sendDraft(DOC, 1);
    const [entry] = await readQueue(db);
    expect(entry).toMatchObject({ name: 'document.set_content', args: { base_version: 1, new_version: true } });
  });

  it('drops a document with its comments and its draft when the project is lost', async () => {
    const { db, engine, server } = await open();
    server.state.version = 1;
    await engine.mutate('document.set_content', save('mine', 0));
    await engine.push();
    expect(await readDraft(db, DOC)).toBeDefined();

    await applyPullChanges(db, pull('2', [], { purge: { projects: [WEB] } }), { resultMarkAtSend: 0 });

    expect(await db.document.count()).toBe(0);
    expect(await db.document_comment.count()).toBe(0);
  });

  it('shows no sub-document below the last level, which the server would refuse with the text written in it', async () => {
    const { engine, store } = await open();
    let parent = DOC;
    for (let level = 2; level <= DOCUMENT_MAX_DEPTH + 1; level++) {
      const child = uuid7();
      await engine.mutate('document.create', { id: child, title: 'Sub', project_id: WEB, parent_id: parent });
      expect(store.row('document', child) !== undefined).toBe(level <= DOCUMENT_MAX_DEPTH);
      if (level <= DOCUMENT_MAX_DEPTH) parent = child;
    }
  });

  it('knows which rows a queued change of a document needs', () => {
    expect(anchorsOf({ name: 'document.create', args: { id: DOC, project_id: WEB, parent_id: id('d9') } })).toEqual([
      { entity: 'project', id: WEB },
      { entity: 'document', id: id('d9') },
    ]);
    expect(
      anchorsOf({ name: 'document_comment.create', args: { id: NOTE, document_id: DOC, parent_id: id('d8') } }),
    ).toEqual([
      { entity: 'document_comment', id: id('d8') },
      { entity: 'document', id: DOC },
    ]);
    expect(anchorsOf({ name: 'document.delete', args: { document_id: DOC } })).toEqual([]);
  });
});
