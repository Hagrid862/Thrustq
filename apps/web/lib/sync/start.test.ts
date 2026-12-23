/**
 * What `openWorkspaceSync` does around the engine when builds change under a tab (#601): the pages the shell kept, the
 * text still in a field when the page is about to reload, and a copy another build has taken.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/error';
import { LOCAL_SCHEMA_VERSION, openLocalDatabase } from '../local-db';
import { ANA, memoryStorage, pull, useFreshIndexedDb, WORKSPACE } from '../local-db/testing';
import { SHELL_CACHE_PREFIX } from '../offline/register';
import { Store } from '../store/store';
import { openWorkspaceSync, type StartOptions } from './start';
import { HAND_OVER_EVENT, KEEP_FORMS_EVENT, UPGRADE_RELOAD_KEY } from './upgrade';

const IDENTITY = { userId: ANA, workspaceId: WORKSPACE };
const ORIGIN = 'https://thrustq.test';

let stops: (() => void)[] = [];

beforeEach(() => {
  useFreshIndexedDb();
  vi.stubGlobal('localStorage', memoryStorage());
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  vi.unstubAllGlobals();
});

async function open(options: StartOptions = {}) {
  const copy = await openWorkspaceSync(IDENTITY, new Store(), {
    send: async () => ({ type: 'results', results: [] }),
    sendPull: async () => pull('1', []),
    ...options,
  });
  stops.push(copy.stop);
  return copy;
}

/** Changes what the stored sync state says, as a page of another build does. */
async function stampSchema(version: number): Promise<void> {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const meta = await db.meta.get('sync');
  if (!meta) throw new Error('No sync state');
  await db.meta.put({ ...meta, schema_version: version });
  db.close();
}

/** CacheStorage with one cache of the shell, holding these addresses. */
function shellCache(...urls: string[]) {
  const kept = new Set(urls);
  vi.stubGlobal('location', { href: `${ORIGIN}/acme/my-issues` });
  vi.stubGlobal('caches', {
    keys: async () => [`${SHELL_CACHE_PREFIX}old`],
    open: async () => ({
      keys: async () => [...kept].map((url) => new Request(url)),
      delete: async (request: Request) => kept.delete(request.url),
    }),
  });
  return kept;
}

describe('a local database another build wrote', () => {
  const PAGES = [`${ORIGIN}/acme/my-issues`, `${ORIGIN}/acme/inbox`, `${ORIGIN}/_next/static/chunks/a.js`];

  it('takes the other kept pages out of the shell when it is reset', async () => {
    await open();
    await stampSchema(LOCAL_SCHEMA_VERSION - 1);
    const kept = shellCache(...PAGES);
    await open();
    expect([...kept]).toEqual([`${ORIGIN}/acme/my-issues`, `${ORIGIN}/_next/static/chunks/a.js`]);
  });

  it('keeps the shell’s pages when the database is as this code left it', async () => {
    await open();
    const kept = shellCache(...PAGES);
    await open();
    expect([...kept]).toEqual(PAGES);
  });

  it('closes a tab whose copy a newer build has taken, asking for unsaved text first', async () => {
    const onCopyLost = vi.fn();
    const window = new EventTarget();
    const handOver = vi.fn();
    window.addEventListener(HAND_OVER_EVENT, handOver);
    vi.stubGlobal('window', window);
    const copy = await open({ onCopyLost });
    await stampSchema(LOCAL_SCHEMA_VERSION + 1);

    expect(await copy.engine.pull()).toEqual({ status: 'closed' });
    expect(handOver).toHaveBeenCalledOnce();
    expect(onCopyLost).toHaveBeenCalledExactlyOnceWith('upgraded');
    expect(copy.engine.canMutate).toBe(false);
  });
});

describe('a server that needs a newer protocol', () => {
  it('asks for what is still in a field before it reloads', async () => {
    const steps: string[] = [];
    const window = Object.assign(new EventTarget(), {
      location: { reload: () => steps.push('reload') },
      addEventListener: EventTarget.prototype.addEventListener,
    });
    window.addEventListener(HAND_OVER_EVENT, () => steps.push('hand over'));
    vi.stubGlobal('window', window);
    const storage = memoryStorage();
    vi.stubGlobal('sessionStorage', storage);
    const copy = await open({ sendPull: async () => ({ type: 'upgrade_required', min_protocol_version: 99 }) });

    await copy.engine.pull();
    expect(steps).toEqual(['hand over', 'reload']);
    expect(storage.getItem(UPGRADE_RELOAD_KEY)).toBe('99');
  });
});

describe('sync stopped by a client error', () => {
  it('asks for what is in an open form at once, and for a field’s text only as the page goes', async () => {
    const window = new EventTarget();
    const handOver = vi.fn();
    const keepForms = vi.fn();
    window.addEventListener(HAND_OVER_EVENT, handOver);
    window.addEventListener(KEEP_FORMS_EVENT, keepForms);
    vi.stubGlobal('window', window);
    const copy = await open({
      sendPull: async () => {
        throw new ApiRequestError('No.', { status: 400, code: 'validation_failed' });
      },
    });

    await copy.engine.pull();
    expect(copy.engine.getStatus().stopped).toBe('client_error');
    // A field's text is left alone while the person may still throw it away with `Esc`.
    expect(handOver).toHaveBeenCalledTimes(0);
    expect(keepForms).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(handOver).toHaveBeenCalledTimes(1);
    expect(keepForms).toHaveBeenCalledTimes(2);
    copy.stop();
    window.dispatchEvent(new Event('pagehide'));
    expect(handOver).toHaveBeenCalledTimes(1);
  });
});
