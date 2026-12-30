// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listLocalDatabases, openLocalDatabase } from '../local-db';
import { useFreshIndexedDb } from '../local-db/testing';
import { identityHints, rememberWorkspaces, writeIdentityHint } from '../sync/identity-hint';
import { askAndForgetOthers } from './forget-others';

const ANA = '01900000-0000-7000-8000-00000000000a';
const ACME = { id: '01900000-0000-7000-8000-000000000001', name: 'Acme', slug: 'acme' };
const GLOBEX = { id: '01900000-0000-7000-8000-000000000002', name: 'Globex', slug: 'globex' };

/** What the API from before several workspaces (#716) answers: `workspace` alone. */
const oldAnswer = (workspace: typeof ACME | null) =>
  ({ user: { id: ANA }, workspace }) as unknown as Parameters<typeof askAndForgetOthers>[0] extends () => Promise<
    infer T
  >
    ? T
    : never;

describe('askAndForgetOthers with an API from before several workspaces', () => {
  beforeEach(() => {
    useFreshIndexedDb();
  });
  afterEach(() => {
    localStorage.clear();
  });

  it('answers the one workspace as the list', async () => {
    await expect(askAndForgetOthers(async () => oldAnswer(ACME))).resolves.toMatchObject({ workspaces: [ACME] });
    await expect(askAndForgetOthers(async () => oldAnswer(null))).resolves.toMatchObject({ workspaces: [] });
  });

  it('keeps the copies and the list of the workspaces it does not name', async () => {
    for (const { id, slug } of [ACME, GLOBEX]) {
      (await openLocalDatabase(ANA, id)).db.close();
      writeIdentityHint(slug, { userId: ANA, workspaceId: id });
    }
    rememberWorkspaces({ userId: ANA, workspaces: [ACME, GLOBEX], canCreate: false });

    const me = await askAndForgetOthers(async () => oldAnswer(ACME));

    expect(me.workspaces).toEqual([ACME, GLOBEX]);
    expect(await listLocalDatabases()).toHaveLength(2);
    expect(identityHints()).toHaveLength(2);
  });

  it('leaves out what is remembered of someone else', async () => {
    rememberWorkspaces({ userId: 'someone-else', workspaces: [GLOBEX], canCreate: false });
    const me = await askAndForgetOthers(async () => oldAnswer(ACME));
    expect(me.workspaces).toEqual([ACME]);
  });
});
