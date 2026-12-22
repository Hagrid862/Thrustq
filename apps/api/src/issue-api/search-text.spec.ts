import type { INestApplication } from '@nestjs/common';
import {
  fold,
  issuePageSchema,
  makeSearchEntry,
  searchNeedle,
  searchResultSchema,
  textMatch,
  titleRank,
} from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { comment, issue, rateLimitCounter } from '../database/schema.js';
import { startApp } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createComment,
  createIssue,
  createProject,
  createTeam,
  createTeamMember,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { RARE_TEXTS } from './issue-search.service.js';

// The search and `q=` read folded texts that the database keeps (#615). They must find what folding every text on each
// request found: here they are compared with the shared ranking (the web command menu's, which folds in JavaScript)
// run over every issue of a small workspace, for one who sees every project and one who doesn't.

/** The searched part of a description or a comment (`DESCRIPTION_CHARS`). */
const SEARCHED = 50_000;

interface Written {
  readonly title: string;
  readonly description?: string;
  /** Oldest first. */
  readonly comments?: readonly string[];
  readonly hidden?: boolean;
}

interface Stored {
  readonly id: string;
  readonly number: number;
  readonly prefix: string;
  readonly title: string;
  readonly description: string;
  readonly comments: string[];
  readonly hidden: boolean;
  readonly updatedAt: Date;
}

// Every word ends in `qq`, which no key, name or other text has.
const corpus: readonly Written[] = [
  { title: 'Zażółćqq gęśląqq jaźńqq' },
  { title: 'Plain title', description: 'Łódźqq i ŚWIĘTOqq w opisie' },
  { title: 'Another title', description: 'nothing here', comments: ['Pierwszy komentarz o łodziqq', 'Źródłoqq'] },
  { title: 'CAFÉqq in capitals', description: 'żółćqq' },
  { title: 'Split words', description: 'alphaqq only', comments: ['betaqq only', 'gammaqq and deltaqq'] },
  { title: 'Øresundqq bridge', description: 'Đakovoqq, straße, Æther' },
  { title: 'Greek and Cyrillic', description: 'ΑΘΗΝΑqq ЖУРНАЛqq' },
  { title: 'Metacharacters', description: 'ready 100%_qq and back\\qq slash' },
  { title: 'Not metacharacters', description: 'ready 100xyqq and backqq slash' },
  { title: 'Plan b for łódźqq' },
  { title: 'Before the cut', description: `edgeqq ${'ą '.repeat(27_500)}` },
  { title: 'Past the cut', description: `${'ą '.repeat(27_500)}edgeqq` },
  { title: 'Long comment before', comments: [`rimqq ${'ę '.repeat(27_500)}`] },
  { title: 'Long comment past', comments: [`${'ę '.repeat(27_500)}rimqq`] },
  { title: 'Secret zażółćqq', description: 'Łódźqq secretqq', comments: ['betaqq alphaqq'], hidden: true },
  { title: 'Quiet secret', description: 'nothing', comments: ['łodziqq secretqq'], hidden: true },
];

const queries = [
  'zażółćqq',
  'zazolcqq',
  'ZAZOLCQQ GESLAQQ',
  'łódźqq',
  'lodzqq swietoqq',
  'łodziqq',
  'zrodloqq komentarz',
  'cafeqq',
  'Café',
  'alphaqq betaqq',
  'betaqq deltaqq',
  'gammaqq deltaqq',
  'oresundqq',
  'øresundqq djakovoqq',
  'đakovoqq',
  'straße æther',
  'αθηναqq',
  'журналqq',
  '100%_qq',
  'back\\qq',
  'b łódźqq',
  'b',
  'edgeqq',
  'rimqq',
  'secretqq',
  'srch-1',
  'srch-',
  '1',
  '12 qq',
  'qq',
  'ą',
  'nothingqq',
  'łódźqq łódźqq',
];

describe.runIf(hasTestDatabase)('search over the stored folded texts', () => {
  vi.setConfig({ testTimeout: 60_000 });
  const database = setupTestDatabase();
  let app: INestApplication;
  let workspaceId: string;
  let ownerId: string;
  const tokens = {} as Record<'owner' | 'member', string>;
  const stored: Stored[] = [];

  beforeAll(async () => {
    app = await startApp(database.url);
    const db = database.db;
    workspaceId = (await createWorkspace(db)).id;
    const owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    ownerId = owner;
    const teamId = (await createTeam(db, { workspaceId })).id;
    const member = (await createTeamMember(db, { teamId })).userId;
    const open = await createProject(db, { teamId, prefix: 'SRCH' });
    const closed = await createProject(db, { teamId, prefix: 'HIDE', access: 'private' });
    for (const [index, written] of corpus.entries()) {
      const target = written.hidden ? closed : open;
      // Apart in time, so the order of equal ranks is known.
      const updatedAt = new Date(Date.UTC(2030, 0, 1, 0, (index * 7) % corpus.length));
      const row = await createIssue(db, {
        projectId: target.id,
        creatorId: owner,
        title: written.title,
        description: written.description ?? '',
        updatedAt,
      });
      for (const [at, body] of (written.comments ?? []).entries()) {
        await createComment(db, {
          issueId: row.id,
          authorId: owner,
          body,
          createdAt: new Date(Date.UTC(2030, 0, at + 1)),
        });
      }
      stored.push({
        id: row.id,
        number: row.number,
        prefix: target.prefix,
        title: written.title,
        description: written.description ?? '',
        comments: [...(written.comments ?? [])].reverse(),
        hidden: written.hidden ?? false,
        updatedAt,
      });
    }
    const service = app.get(ApiTokenService);
    for (const [who, userId] of [
      ['owner', owner],
      ['member', member],
    ] as const) {
      tokens[who] = (await service.create(userId, { name: who, scope: 'read', expiresInDays: 30 })).secret;
    }
  });
  afterAll(() => app?.close());
  beforeEach(async () => {
    await database.db.delete(rateLimitCounter);
  });

  const get = (path: string, who: 'owner' | 'member') =>
    request(app.getHttpServer())
      .get(`/api/workspaces/${workspaceId}${path}`)
      .set({ Authorization: `Bearer ${tokens[who]}` });

  const search = async (text: string, who: 'owner' | 'member') => {
    const response = await get(`/search?limit=50&q=${encodeURIComponent(text)}`, who);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return searchResultSchema.parse(response.body).items.map((hit) => [hit.issue.id, hit.match?.field ?? null]);
  };
  const list = async (text: string, who: 'owner' | 'member') => {
    const response = await get(`/issues?limit=100&q=${encodeURIComponent(text)}`, who);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return issuePageSchema.parse(response.body).items.map((entry) => entry.id);
  };

  const seenBy = (who: 'owner' | 'member') => stored.filter((entry) => who === 'owner' || !entry.hidden);
  const newestFirst = (a: Stored, b: Stored) => b.updatedAt.getTime() - a.updatedAt.getTime();

  /** What the shared ranking finds when it is given every issue, in its order. */
  function ranked(text: string, who: 'owner' | 'member') {
    const needle = searchNeedle(text);
    if (!needle) return [];
    return seenBy(who)
      .flatMap((entry): { entry: Stored; rank: number; field: 'description' | 'comment' | null }[] => {
        const searchEntry = makeSearchEntry(entry.title, entry.prefix, `${entry.prefix}-${entry.number}`);
        const byTitle = titleRank(searchEntry, String(entry.number), needle);
        if (byTitle !== null) return [{ entry, rank: byTitle, field: null }];
        const comments = entry.comments.map((body) => ({ text: body, folded: fold(body) }));
        // A comment is searched as far as a description: a word further on doesn't make the issue a candidate.
        const reachable = needle.words.every((word) =>
          [entry.title, entry.description.slice(0, SEARCHED), ...entry.comments.map((c) => c.slice(0, SEARCHED))]
            .map(fold)
            .some((part) => word.length < 2 || part.includes(word)),
        );
        const match = textMatch(entry.description.slice(0, SEARCHED), searchEntry, needle.words, comments);
        return reachable && match ? [{ entry, rank: match.rank, field: match.field }] : [];
      })
      .sort((a, b) => a.rank - b.rank || newestFirst(a.entry, b.entry))
      .map((hit) => [hit.entry.id, hit.field]);
  }

  /** Every word in the title or the searched part of the description, newest first. */
  function listed(text: string, who: 'owner' | 'member') {
    const words = fold(text).trim().split(/\s+/);
    return seenBy(who)
      .filter((entry) => {
        const parts = [fold(entry.title), fold(entry.description.slice(0, SEARCHED))];
        return words.every((word) => parts.some((part) => part.includes(word)));
      })
      .sort(newestFirst)
      .map((entry) => entry.id);
  }

  async function agrees(who: 'owner' | 'member') {
    let hits = 0;
    for (const text of queries) {
      const expected = ranked(text, who);
      hits += expected.length;
      expect(await search(text, who), text).toEqual(expected);
      expect(await list(text, who), `q=${text}`).toEqual(listed(text, who));
    }
    expect(hits).toBeGreaterThan(50);
  }

  // Few texts have each word here, so the search starts from those texts (`rareWord`).
  it.each(['owner', 'member'] as const)('finds and orders as the shared ranking over every text, for the %s', agrees);

  // Now every word is in as many texts as make it common, all of another workspace: the search reads the issues
  // newest first instead, and must find the same.
  it('finds and orders the same when the words are common', async () => {
    const db = database.db;
    const elsewhere = await createProject(db, { prefix: 'ELSE' });
    await db.execute(sql`insert into ${issue} (id, project_id, number, title, description, creator_id)
      select uuidv7(), ${elsewhere.id}, n, 'Filler', ${queries.join(' ')}, ${ownerId}
      from generate_series(1, ${RARE_TEXTS}::int) as n`);
    await agrees('owner');
    await agrees('member');
  });

  it('shows nothing of a project the person does not see', async () => {
    const hidden = new Set(stored.filter((entry) => entry.hidden).map((entry) => entry.id));
    for (const text of ['secretqq', 'zazolcqq', 'alphaqq betaqq', 'łodziqq']) {
      expect(
        (await search(text, 'owner')).some(([id]) => hidden.has(id as string)),
        text,
      ).toBe(true);
      expect(
        (await search(text, 'member')).filter(([id]) => hidden.has(id as string)),
        text,
      ).toEqual([]);
      expect(
        (await list(text, 'member')).filter((id) => hidden.has(id)),
        text,
      ).toEqual([]);
    }
  });

  it('follows every write of a title, a description and a comment', async () => {
    const db = database.db;
    const [entry] = stored as [Stored];
    const ids = async (text: string) => (await search(text, 'member')).map(([id]) => id);

    await db.update(issue).set({ title: 'Renamed źdźbłoqq' }).where(eq(issue.id, entry.id));
    expect(await ids('zdzbloqq')).toEqual([entry.id]);
    expect(await ids('geslaqq')).toEqual([]);

    await db.update(issue).set({ description: 'Świeżyqq opis' }).where(eq(issue.id, entry.id));
    expect(await ids('swiezyqq')).toEqual([entry.id]);
    expect(await list('swiezyqq', 'member')).toEqual([entry.id]);

    const added = await createComment(db, { issueId: entry.id, body: 'Dopisekqq łatwyqq' });
    expect(await ids('latwyqq')).toEqual([entry.id]);
    await db.update(comment).set({ body: 'Poprawkaqq' }).where(eq(comment.id, added.id));
    expect(await ids('latwyqq')).toEqual([]);
    expect(await ids('poprawkaqq')).toEqual([entry.id]);
    await db.delete(comment).where(eq(comment.id, added.id));
    expect(await ids('poprawkaqq')).toEqual([]);
  });
});
