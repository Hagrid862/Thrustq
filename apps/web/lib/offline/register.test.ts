import { describe, expect, it, vi } from 'vitest';
import * as quick from '../markdown/quick';
import {
  dropOtherPages,
  keepFiles,
  registerShellWorker,
  removeShell,
  SHELL_CACHE_PREFIX,
  warmMessage,
} from './register';

const ORIGIN = 'https://thrustq.test';

describe('warmMessage', () => {
  it('lists the built files of this origin the page loaded, once each', () => {
    expect(
      warmMessage(
        `${ORIGIN}/acme/my-issues`,
        [
          `${ORIGIN}/_next/static/chunks/a.js`,
          `${ORIGIN}/_next/static/chunks/a.js`,
          `${ORIGIN}/_next/static/media/inter.woff2`,
          `${ORIGIN}/api/auth/me`,
          'https://cdn.test/_next/static/chunks/b.js',
          `${ORIGIN}/acme/my-issues`,
          'not a url',
        ],
        ORIGIN,
      ),
    ).toEqual({
      type: 'warm',
      url: `${ORIGIN}/acme/my-issues`,
      assets: [`${ORIGIN}/_next/static/chunks/a.js`, `${ORIGIN}/_next/static/media/inter.woff2`],
      board: true,
    });
  });
});

describe('registerShellWorker', () => {
  const page = () => ({ url: `${ORIGIN}/acme/my-issues`, resources: [`${ORIGIN}/_next/static/chunks/a.js`] });

  it('registers the worker for the whole app, always asking the server for its script, and tells it the page', async () => {
    const postMessage = vi.fn();
    const container = {
      register: vi.fn(async () => ({}) as ServiceWorkerRegistration),
      ready: Promise.resolve({ active: { postMessage } } as unknown as ServiceWorkerRegistration),
      controller: null,
      oncontrollerchange: null,
    };
    expect(await registerShellWorker({ enabled: true, container, page })).toBe(true);
    expect(container.register).toHaveBeenCalledWith('/sw.js', { scope: '/', updateViaCache: 'none' });
    expect(postMessage).toHaveBeenCalledWith({
      type: 'warm',
      url: `${ORIGIN}/acme/my-issues`,
      assets: [`${ORIGIN}/_next/static/chunks/a.js`],
      board: true,
    });
  });

  it('tells the worker that phone web has no board, so it fetches none', async () => {
    const postMessage = vi.fn();
    const container = {
      register: vi.fn(async () => ({}) as ServiceWorkerRegistration),
      ready: Promise.resolve({ active: { postMessage } } as unknown as ServiceWorkerRegistration),
      controller: null,
      oncontrollerchange: null,
    };
    await registerShellWorker({ enabled: true, container, page, board: () => false });
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ board: false }));
  });

  it('tells a worker that takes the tab over too, each worker once', async () => {
    const first = { postMessage: vi.fn() } as unknown as ServiceWorker;
    const next = { postMessage: vi.fn() } as unknown as ServiceWorker;
    const container = {
      register: vi.fn(async () => ({}) as ServiceWorkerRegistration),
      ready: Promise.resolve({ active: first } as ServiceWorkerRegistration),
      controller: null as ServiceWorker | null,
      oncontrollerchange: null as ((event: Event) => void) | null,
    };
    await registerShellWorker({ enabled: true, container, page });
    // The first worker claiming the page it was already told about.
    container.controller = first;
    container.oncontrollerchange?.(new Event('controllerchange'));
    expect(first.postMessage).toHaveBeenCalledOnce();

    // A deploy: its worker takes over, with an empty cache.
    container.controller = next;
    container.oncontrollerchange?.(new Event('controllerchange'));
    expect(next.postMessage).toHaveBeenCalledExactlyOnceWith(warmMessage(page().url, page().resources, ORIGIN));
  });

  it('tells the worker about a file that was still on its way, and only the files', async () => {
    const postMessage = vi.fn();
    const container = {
      register: vi.fn(async () => ({}) as ServiceWorkerRegistration),
      ready: Promise.resolve({ active: { postMessage } } as unknown as ServiceWorkerRegistration),
      controller: null,
      oncontrollerchange: null,
    };
    let arrive: (names: readonly string[]) => void = () => {};
    await registerShellWorker({ enabled: true, container, page, watch: (onFiles) => (arrive = onFiles) });
    postMessage.mockClear();

    arrive([`${ORIGIN}/api/sync`]);
    expect(postMessage).not.toHaveBeenCalled();
    arrive([`${ORIGIN}/_next/static/chunks/board.js`, `${ORIGIN}/api/sync`]);
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({
      type: 'warm',
      url: `${ORIGIN}/`,
      assets: [`${ORIGIN}/_next/static/chunks/board.js`],
      board: true,
    });
  });

  it('tells the worker about the files of a web worker, whether they arrive before or after it hears of the page', async () => {
    const postMessage = vi.fn();
    const container = {
      register: vi.fn(async () => ({}) as ServiceWorkerRegistration),
      ready: Promise.resolve({ active: { postMessage } } as unknown as ServiceWorkerRegistration),
      controller: null,
      oncontrollerchange: null,
    };
    const early = `${ORIGIN}/_next/static/chunks/early.js`;
    const later = `${ORIGIN}/_next/static/chunks/later.js`;
    keepFiles([early]);
    await registerShellWorker({ enabled: true, container, page, watch: () => {} });
    expect(postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ assets: expect.arrayContaining([early, ...page().resources]) }),
    );
    keepFiles([later]);
    expect(postMessage).toHaveBeenLastCalledWith(warmMessage(`${ORIGIN}/`, [later], ORIGIN));
  });

  it('does nothing outside production, or where the browser has no service workers', async () => {
    const register = vi.fn();
    const container = { register, ready: new Promise<never>(() => {}), controller: null, oncontrollerchange: null };
    expect(await registerShellWorker({ enabled: false, container, page })).toBe(false);
    expect(await registerShellWorker({ enabled: true, container: null, page })).toBe(false);
    expect(register).not.toHaveBeenCalled();
    // The tests run with NODE_ENV=test, so the default is off.
    expect(await registerShellWorker({ container, page })).toBe(false);
  });

  it('does not throw when the worker cannot be registered', async () => {
    const container = {
      register: vi.fn(async () => {
        throw new Error('blocked');
      }),
      ready: new Promise<never>(() => {}),
      controller: null,
      oncontrollerchange: null,
    };
    expect(await registerShellWorker({ enabled: true, container, page })).toBe(false);
  });
});

describe('removeShell', () => {
  const registration = (script: string) => ({
    active: { scriptURL: `${ORIGIN}${script}` } as ServiceWorker,
    unregister: vi.fn(async () => true),
  });

  it('unregisters the worker before it deletes the caches of the shell, and nothing else', async () => {
    const steps: string[] = [];
    const ours = registration('/sw.js');
    const other = registration('/other-worker.js');
    ours.unregister.mockImplementation(async () => {
      steps.push('unregister');
      return true;
    });
    const names = [`${SHELL_CACHE_PREFIX}build-1`, `${SHELL_CACHE_PREFIX}build-2`, 'other'];
    await removeShell(
      {
        keys: async () => names,
        delete: async (name) => {
          steps.push(`delete ${name}`);
          return true;
        },
      },
      { getRegistrations: async () => [ours, other] },
    );
    expect(steps).toEqual(['unregister', `delete ${SHELL_CACHE_PREFIX}build-1`, `delete ${SHELL_CACHE_PREFIX}build-2`]);
    expect(other.unregister).not.toHaveBeenCalled();
  });

  it('deletes the caches even when the worker cannot be unregistered', async () => {
    const deleted: string[] = [];
    await removeShell(
      {
        keys: async () => [`${SHELL_CACHE_PREFIX}b`],
        delete: async (name) => {
          deleted.push(name);
          return true;
        },
      },
      {
        getRegistrations: async () => {
          throw new Error('blocked');
        },
      },
    );
    expect(deleted).toEqual([`${SHELL_CACHE_PREFIX}b`]);
  });

  it('forgets the texts the page parses itself', async () => {
    const forget = vi.spyOn(quick, 'forgetQuick');
    await removeShell(undefined, null);
    expect(forget).toHaveBeenCalledOnce();
  });

  it('never throws, with no cache storage, no workers or a blocked storage', async () => {
    await expect(removeShell(undefined, null)).resolves.toBeUndefined();
    await expect(
      removeShell(
        {
          keys: async () => {
            throw new Error('blocked');
          },
          delete: async () => true,
        },
        null,
      ),
    ).resolves.toBeUndefined();
  });
});

describe('dropOtherPages', () => {
  const PAGE = `${ORIGIN}/acme/my-issues`;

  it('leaves this page and the built files, in the shell’s caches only, and notes the addresses taken out', async () => {
    const caches = new Map(
      [`${SHELL_CACHE_PREFIX}build-1`, 'other'].map((name) => [
        name,
        new Set([PAGE, `${ORIGIN}/acme/inbox`, `${ORIGIN}/_next/static/chunks/a.js`]),
      ]),
    );
    const storage = {
      keys: async () => [...caches.keys()],
      open: async (name: string) => {
        const entries = caches.get(name) ?? new Set<string>();
        caches.set(name, entries);
        return {
          keys: async () => [...entries].map((url) => new Request(url)),
          put: async (request: RequestInfo | URL) => void entries.add(String(request)),
          delete: async (request: RequestInfo | URL) => entries.delete((request as Request).url),
        };
      },
    };
    await dropOtherPages(`${PAGE}#comment-1`, storage);
    // A second reset leaves the note as it is.
    await dropOtherPages(PAGE, storage);
    expect([...(caches.get(`${SHELL_CACHE_PREFIX}dropped`) ?? [])]).toEqual([`${ORIGIN}/acme/inbox`]);
    expect([...(caches.get(`${SHELL_CACHE_PREFIX}build-1`) ?? [])]).toEqual([
      PAGE,
      `${ORIGIN}/_next/static/chunks/a.js`,
    ]);
    expect(caches.get('other')?.size).toBe(3);
  });

  it('never throws, with no cache storage or a blocked one', async () => {
    await expect(dropOtherPages(PAGE, undefined)).resolves.toBeUndefined();
    const blocked = async () => {
      throw new Error('blocked');
    };
    await expect(dropOtherPages(PAGE, { keys: blocked, open: blocked })).resolves.toBeUndefined();
  });
});
