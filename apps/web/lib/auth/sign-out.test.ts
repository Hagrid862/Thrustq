// @vitest-environment jsdom
import { Dexie } from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { legacyDashboard, legacyKey } from '../insights/dashboard';
import { readCommentDraft, writeCommentDraft } from '../issue/comment-drafts';
import { emptyDraft, keepCreateDraft, readKeptCreateDraft } from '../issue/create-issue';
import { applyPullChanges, enqueueMutation, openLocalDatabase, uuid7 } from '../local-db';
import { ANA, BEN, id, pull, rows, upsert, useFreshIndexedDb, WEB, WORKSPACE } from '../local-db/testing';
import { rememberQuick } from '../markdown/quick';
import { lastAppPage, rememberAppPage } from '../settings/return';
import { readIdentityHint, writeIdentityHint } from '../sync/start';
import { noteDiscarded, takeDiscarded } from './forget-others';
import { prepareSignOut, retryPendingSignOut, signOut } from './sign-out';
import { isSignOutPending, onSignedOutElsewhere } from './sign-out-state';

const OTHER_WORKSPACE = id('2');

/** Every database name on the origin, straight from IndexedDB. */
async function databaseNames(): Promise<string[]> {
  return (await indexedDB.databases()).flatMap((database) => (database.name ? [database.name] : [])).sort();
}

/** A local copy with rows and one change still queued, as an earlier visit left it. */
async function fill(userId: string, workspaceId: string) {
  const { db } = await openLocalDatabase(userId, workspaceId);
  await applyPullChanges(db, pull('1', [upsert('project', rows.project(WEB, 'WEB'))]), { resultMarkAtSend: 0 });
  await enqueueMutation(db, { mutation_id: uuid7(), name: 'issue.set_title', args: {} });
  return db;
}

describe('signing out', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    localStorage.clear();
  });
  afterEach(() => {
    localStorage.clear();
  });

  describe('signOut', () => {
    it('leaves no Thrustq data in IndexedDB, with the database open and a queue in it', async () => {
      const open = await fill(ANA, WORKSPACE);
      (await fill(ANA, OTHER_WORKSPACE)).close();
      (await fill(BEN, WORKSPACE)).close();
      const stray = new Dexie('thrustq:left-by-an-older-version');
      stray.version(1).stores({ things: 'id' });
      await stray.open();
      stray.close();
      const end = vi.fn(async () => true);
      const navigate = vi.fn();
      const engine = { close: vi.fn() };

      await signOut(engine, { end, navigate });

      expect((await databaseNames()).filter((name) => name.startsWith('thrustq'))).toEqual([]);
      expect(open.isOpen()).toBe(false);
      expect(engine.close).toHaveBeenCalledOnce();
      expect(end).toHaveBeenCalledOnce();
      expect(navigate).toHaveBeenCalledExactlyOnceWith('/sign-in');
    });

    it('drops a count of discarded changes that was not shown, so the next person is not told it', async () => {
      noteDiscarded(2);
      await signOut(null, { end: async () => true, navigate: vi.fn() });
      expect(takeDiscarded()).toBe(0);
    });

    it('forgets who was signed in, so nothing opens a copy next time', async () => {
      writeIdentityHint('acme', { userId: ANA, workspaceId: WORKSPACE });
      writeIdentityHint('other', { userId: BEN, workspaceId: OTHER_WORKSPACE });
      await signOut(null, { end: async () => true, navigate: vi.fn() });
      expect(readIdentityHint('acme')).toBeNull();
      expect(readIdentityHint('other')).toBeNull();
    });

    it('forgets every unsent comment text, so no draft outlives the copy', async () => {
      const owner = { userId: ANA, workspaceId: WORKSPACE, issueId: id('d1') };
      writeCommentDraft(owner, 'half a thought');
      await signOut(null, { end: async () => true, navigate: vi.fn() });
      expect(readCommentDraft(owner)).toBe('');
    });

    it('forgets the dashboards an older version kept here, of every account and workspace', async () => {
      const owners = [
        { userId: ANA, workspaceId: WORKSPACE },
        { userId: BEN, workspaceId: OTHER_WORKSPACE },
      ];
      for (const owner of owners) localStorage.setItem(legacyKey(owner), '["slice=project"]');
      localStorage.setItem('unrelated', 'kept');
      await signOut(null, { end: async () => true, navigate: vi.fn() });
      expect(owners.map(legacyDashboard)).toEqual([null, null]);
      expect(localStorage.getItem('unrelated')).toBe('kept');
    });

    it('forgets a create form kept across a reload', async () => {
      const owner = { userId: ANA, workspaceId: WORKSPACE };
      keepCreateDraft(owner, { ...emptyDraft(WEB), title: 'half a thought' });
      await signOut(null, { end: async () => true, navigate: vi.fn() });
      expect(readKeptCreateDraft(owner)).toBeNull();
    });

    it('forgets where “Back to app” leads', async () => {
      rememberAppPage(ANA, 'acme', '/acme/inbox');
      await signOut(null, { end: async () => true, navigate: vi.fn() });
      expect(lastAppPage(ANA, 'acme')).toBe('/acme/my-issues');
    });

    it('forgets the hashes of long texts, also against a parse that ends on the way', async () => {
      writeIdentityHint('acme', { userId: ANA, workspaceId: WORKSPACE });
      rememberQuick('a long text');
      expect(localStorage.getItem('thrustq-quick-markdown')).not.toBeNull();
      await signOut(null, {
        clearShell: async () => rememberQuick('parsed while signing out'),
        end: async () => true,
        navigate: vi.fn(),
      });
      rememberQuick('parsed after it');
      expect(localStorage.getItem('thrustq-quick-markdown')).toBeNull();
    });

    it('deletes the copy before it ends the session, and tells the other tabs in between', async () => {
      (await fill(ANA, WORKSPACE)).close();
      const steps: string[] = [];
      const stop = onSignedOutElsewhere(() => steps.push('signal'));
      // `storage` fires in other tabs only: deliver it by hand, as the browser would.
      const deliver = () =>
        window.dispatchEvent(new StorageEvent('storage', { key: 'thrustq:signed-out', newValue: 'x' }));
      const end = vi.fn(async () => {
        steps.push(`end, ${(await databaseNames()).length} databases left`);
        deliver();
        return true;
      });
      await signOut(null, { end, navigate: () => steps.push('navigate') });
      stop();
      expect(steps).toEqual(['end, 0 databases left', 'signal', 'navigate']);
      expect(localStorage.getItem('thrustq:signed-out')).not.toBeNull();
    });

    it('deletes what the shell worker kept, with the local copy and before the session ends (#457)', async () => {
      const steps: string[] = [];
      await signOut(null, {
        deleteAll: async () => void steps.push('copy'),
        clearShell: async () => void steps.push('shell'),
        end: async () => {
          steps.push('end');
          return true;
        },
        navigate: () => steps.push('navigate'),
      });
      expect(steps).toEqual(['copy', 'shell', 'end', 'navigate']);
    });

    it('still signs out offline: the shell goes too, with no request', async () => {
      const caches = new Map([
        ['thrustq-shell-build-1', 1],
        ['unrelated', 1],
      ]);
      vi.stubGlobal('caches', {
        keys: async () => [...caches.keys()],
        delete: async (name: string) => caches.delete(name),
      });
      try {
        await signOut(null, { end: async () => false, navigate: vi.fn() });
        expect([...caches.keys()]).toEqual(['unrelated']);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('does not end the session or leave when the shell cannot be deleted either', async () => {
      const end = vi.fn(async () => true);
      const navigate = vi.fn();
      await expect(
        signOut(null, { clearShell: () => Promise.reject(new Error('blocked')), end, navigate }),
      ).rejects.toThrow('blocked');
      expect(end).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
    });

    it('marks the sign-out while it runs, so no provider opens a copy meanwhile', async () => {
      let during = false;
      const deleteAll = async () => {
        during = isSignOutPending();
      };
      await signOut(null, { deleteAll, end: async () => true, navigate: vi.fn() });
      expect(during).toBe(true);
      expect(isSignOutPending()).toBe(false);
    });

    it('still signs out offline: the copy goes, sign-in opens, the session is revoked later', async () => {
      (await fill(ANA, WORKSPACE)).close();
      const navigate = vi.fn();
      await signOut(null, { end: async () => false, navigate });
      expect(await databaseNames()).toEqual([]);
      expect(navigate).toHaveBeenCalledExactlyOnceWith('/sign-in');
      expect(isSignOutPending()).toBe(true);

      const end = vi.fn(async () => true);
      await retryPendingSignOut(end);
      expect(end).toHaveBeenCalledOnce();
      expect(isSignOutPending()).toBe(false);
    });

    it('does not touch the session or leave when the copy cannot be deleted', async () => {
      const end = vi.fn(async () => true);
      const navigate = vi.fn();
      const failure = new Error('blocked');
      await expect(
        signOut(null, {
          deleteAll: () => Promise.reject(failure),
          end,
          navigate,
        }),
      ).rejects.toBe(failure);
      expect(end).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      expect(isSignOutPending()).toBe(false);
    });
  });

  describe('retryPendingSignOut', () => {
    it('sends nothing when no sign-out is pending', async () => {
      const end = vi.fn(async () => true);
      await retryPendingSignOut(end);
      expect(end).not.toHaveBeenCalled();
    });

    it('keeps trying while the session cannot be ended', async () => {
      localStorage.setItem('thrustq:sign-out-pending', '1');
      await retryPendingSignOut(async () => false);
      expect(isSignOutPending()).toBe(true);
    });
  });

  describe('prepareSignOut', () => {
    it('sends the queue first when online, then counts what is left', async () => {
      const db = await fill(ANA, WORKSPACE);
      const push = vi.fn(async () => {
        await db.queue.clear();
        return { status: 'pushed' as const, batches: 1 };
      });
      expect(await prepareSignOut({ push }, { online: () => true })).toBe(0);
      expect(push).toHaveBeenCalledOnce();
      db.close();
    });

    it('counts changes a push did not get through', async () => {
      (await fill(ANA, WORKSPACE)).close();
      const push = vi.fn(async () => ({ status: 'failed' as const, batches: 0, error: new Error('down') }));
      expect(await prepareSignOut({ push }, { online: () => true })).toBe(1);
    });

    it('waits out a retry time that fits in the flush, then sends', async () => {
      const db = await fill(ANA, WORKSPACE);
      const push = vi
        .fn()
        .mockImplementationOnce(async () => ({ status: 'waiting' as const, batches: 0, retryAt: Date.now() + 20 }))
        .mockImplementation(async () => {
          await db.queue.clear();
          return { status: 'pushed' as const, batches: 1 };
        });
      expect(await prepareSignOut({ push }, { online: () => true })).toBe(0);
      expect(push).toHaveBeenCalledTimes(2);
      db.close();
    });

    it('does not wait for a retry time beyond the flush', async () => {
      (await fill(ANA, WORKSPACE)).close();
      const push = vi.fn(async () => ({ status: 'waiting' as const, batches: 0, retryAt: Date.now() + 60_000 }));
      expect(await prepareSignOut({ push }, { online: () => true, timeoutMs: 1_000 })).toBe(1);
      expect(push).toHaveBeenCalledOnce();
    });

    it('does not try to send offline, and counts every unsent change', async () => {
      (await fill(ANA, WORKSPACE)).close();
      (await fill(ANA, OTHER_WORKSPACE)).close();
      const push = vi.fn();
      expect(await prepareSignOut({ push }, { online: () => false })).toBe(2);
      expect(push).not.toHaveBeenCalled();
    });

    it('counts the queue without an engine, when the session is not confirmed', async () => {
      (await fill(ANA, WORKSPACE)).close();
      expect(await prepareSignOut(null)).toBe(1);
    });

    it('is zero for an empty queue, so nothing is asked', async () => {
      const { db } = await openLocalDatabase(ANA, WORKSPACE);
      db.close();
      expect(await prepareSignOut(null)).toBe(0);
    });

    it('does not wait for a push that never answers', async () => {
      (await fill(ANA, WORKSPACE)).close();
      const push = () => new Promise<never>(() => {});
      expect(await prepareSignOut({ push }, { online: () => true, timeoutMs: 10 })).toBe(1);
    });
  });
});
