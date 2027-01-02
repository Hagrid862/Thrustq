import type { INestApplication } from '@nestjs/common';
import {
  fold,
  issuePageSchema,
  makeSearchEntry,
  searchNeedle,
  searchResultSchema,
  TYPO_BELOW,
  textMatch,
  titleRank,
  typoMatch,
} from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiTokenService } from '../auth/api-token.service.js';
import { comment, issue, rateLimitCounter } from '../database/schema.js';
import { startApp } from '../leak-suite/world.js';
import { recordQueries } from '../test/budget.js';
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
import { RARE_TEXTS } from './fold-sql.js';
import { IssueReader } from './issue-reader.service.js';
import { IssueSearch } from './issue-search.service.js';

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
  // Numbers to JavaScript, not to `pg_trgm`, which takes no trigram from them.
  { title: 'Half a cup ½½½', description: 'x²²² qq', comments: ['step ①②③ qq'] },
  // Words with fewer than three letters or digits in a row, which the punctuation still gives trigrams.
  { title: 'Pipeline ci/cd', description: 'version v1.2 of ab.1', comments: ['qa: ok'] },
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
  '½½½',
  'x²²²',
  '①②③',
  'cup ½½½',
  'ci/cd',
  'v1.2',
  'ab.1',
  'qa: ok',
  // With a typo: in a title from four letters, in a description or a comment from six.
  'zazlocqq',
  'gęsląqq jaźnqq',
  'plian titel',
  'komentraz',
  'alpahqq betaq',
  'gamaqq deltqq',
  'oresudnqq',
  'mteacharacters slahs',
  'raedy 100%_qq',
  'piepline',
];

describe.runIf(hasTestDatabase)('search over the stored folded texts', () => {
  vi.setConfig({ testTimeout: 60_000 });
  const database = setupTestDatabase();
  let app: INestApplication;
  let workspaceId: string;
  let teamId: string;
  let ownerId: string;
  let memberId: string;
  const tokens = {} as Record<'owner' | 'member', string>;
  const stored: Stored[] = [];

  beforeAll(async () => {
    app = await startApp(database.url);
    const db = database.db;
    workspaceId = (await createWorkspace(db)).id;
    const owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    ownerId = owner;
    teamId = (await createTeam(db, { workspaceId })).id;
    const member = (await createTeamMember(db, { teamId })).userId;
    memberId = member;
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
    type Hit = { entry: Stored; rank: number; field: 'description' | 'comment' | null };
    const exact = seenBy(who).flatMap((entry): Hit[] => {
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
    });
    const found = new Set(exact.map((hit) => hit.entry.id));
    const typos =
      exact.length >= TYPO_BELOW
        ? []
        : seenBy(who)
            .filter((entry) => !found.has(entry.id))
            .flatMap((entry): Hit[] => {
              const searchEntry = makeSearchEntry(entry.title, entry.prefix, `${entry.prefix}-${entry.number}`);
              const comments = entry.comments.map((body) => body.slice(0, SEARCHED));
              const match = typoMatch(
                entry.description.slice(0, SEARCHED),
                searchEntry,
                needle,
                comments.map((body) => ({ text: body, folded: fold(body) })),
              );
              return match ? [{ entry, rank: match.rank, field: match.text?.field ?? null }] : [];
            });
    return [...exact, ...typos]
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

  async function agrees(who: 'owner' | 'member', texts: readonly string[] = queries) {
    let hits = 0;
    for (const text of texts) {
      const expected = ranked(text, who).slice(0, 50);
      hits += expected.length;
      expect(await search(text, who), text).toEqual(expected);
      expect(await list(text, who), `q=${text}`).toEqual(listed(text, who).slice(0, 100));
    }
    expect(hits).toBeGreaterThan(50);
  }

  it.each(['owner', 'member'] as const)('finds and orders as the shared ranking over every text, for the %s', (who) =>
    agrees(who),
  );

  let replays: ReturnType<typeof database.openPool> | undefined;

  /** The rows of issues, comments and their folded texts that the statements of `work` read, counted by running them again. */
  async function rowsRead(
    work: () => Promise<unknown>,
    relations: readonly string[] = ['issue', 'issue_search', 'comment', 'comment_search'],
  ): Promise<number> {
    const recorder = recordQueries();
    try {
      await work();
    } finally {
      recorder.stop();
    }
    interface Node {
      readonly 'Relation Name'?: string;
      readonly 'Actual Rows': number;
      readonly 'Actual Loops': number;
      readonly 'Rows Removed by Filter'?: number;
      readonly Plans?: readonly Node[];
    }
    const counted = new Set(relations);
    const rows = (node: Node): number =>
      (counted.has(node['Relation Name'] ?? '')
        ? (node['Actual Rows'] + (node['Rows Removed by Filter'] ?? 0)) * node['Actual Loops']
        : 0) + (node.Plans ?? []).reduce((sum, child) => sum + rows(child), 0);
    replays ??= database.openPool(1);
    const client = await replays.connect();
    let read = 0;
    try {
      // The statements of the read's own transaction, not of the background jobs, in the recorded order, so each runs
      // under the settings it had.
      const own = recorder.queries.find((query) => query.text.includes('set_config'))?.connection;
      for (const { text, values } of recorder.queries.filter((query) => query.connection === own)) {
        if (!text.startsWith('select') || text.startsWith('select set_config')) {
          await client.query(text, [...values]);
          continue;
        }
        const { rows: explained } = await client.query<{ 'QUERY PLAN': [{ Plan: Node }] }>(
          `explain (analyze, format json) ${text}`,
          [...values],
        );
        read += rows((explained[0] as (typeof explained)[number])['QUERY PLAN'][0].Plan);
      }
    } finally {
      client.release();
    }
    return read;
  }

  // Few texts have each word above, so the database starts from them (`issuesWithRareWord`). Here every word is in as
  // many texts of the workspace as make it common: the issues are read newest first instead, and must find the same.
  it('finds and orders the same when the words are common in the workspace', async () => {
    const db = database.db;
    const fill = await createProject(db, { teamId, prefix: 'FILL' });
    // Older than the rest, with the words in the description only: they rank after every issue above.
    const words = queries.join(' ');
    await db.execute(sql`insert into ${issue} (id, project_id, number, title, description, creator_id, updated_at)
      select uuidv7(), ${fill.id}, n, 'Filler', ${words}::text, ${ownerId}, timestamptz '2000-01-01' + n * interval '1 minute'
      from generate_series(1, ${RARE_TEXTS}::int) as n`);
    const { rows } = await db.execute<{ id: string; number: number; updated_at: string }>(
      sql`select id, number, updated_at from ${issue} where project_id = ${fill.id}`,
    );
    const fillers = rows.map((row) => ({
      id: row.id,
      number: row.number,
      prefix: 'FILL',
      title: 'Filler',
      description: words,
      comments: [],
      hidden: false,
      updatedAt: new Date(row.updated_at),
    }));
    stored.push(...fillers);
    try {
      // The words, not the keys and numbers: those match the fillers' keys too, past what the search ranks.
      const texts = queries.filter((text) => text.includes('qq') && !/[0-9]/.test(text));
      await agrees('owner', texts);
      await agrees('member', texts);
    } finally {
      stored.splice(-fillers.length);
      await db.delete(issue).where(eq(issue.projectId, fill.id));
    }
  });

  // An issue has several texts, so a word can be in many texts of few issues. Those are still found from the word.
  it('reads the issues of a word few issues have, not every issue', async () => {
    const db = database.db;
    const fill = await createProject(db, { teamId, prefix: 'MANY' });
    await db.execute(sql`insert into ${issue} (id, project_id, number, title, creator_id, updated_at)
      select uuidv7(), ${fill.id}, n, 'Filler', ${ownerId}, timestamptz '2031-01-01' from generate_series(1, 400) as n`);
    await db.execute(sql`insert into ${issue} (id, project_id, number, title, creator_id, updated_at)
      select uuidv7(), ${fill.id}, 400 + n, 'Clumped', ${ownerId}, timestamptz '1999-01-01' from generate_series(1, 10) as n`);
    await db.execute(sql`insert into ${comment} (id, issue_id, author_id, body)
      select uuidv7(), id, ${ownerId}, 'clumpqq' from ${issue}, generate_series(1, 150)
      where project_id = ${fill.id} and title = 'Clumped'`);
    // A word without three letters or digits in a row is looked up too, when punctuation gives it trigrams.
    await db.execute(
      sql`update ${issue} set title = 'Clumped zq/jx' where project_id = ${fill.id} and title = 'Clumped'`,
    );
    await db.execute(sql`analyze`);

    for (const word of ['clumpqq', 'zq/jx']) {
      let found = 0;
      const read = await rowsRead(async () => {
        found = (await app.get(IssueSearch).search(ownerId, workspaceId, word, 50)).items.length;
      }, ['issue', 'issue_search']);
      expect(found, word).toBe(10);
      expect(read, word).toBeLessThan(100);
    }

    await db.execute(
      sql`delete from ${comment} where issue_id in (select id from ${issue} where project_id = ${fill.id})`,
    );
    await db.delete(issue).where(eq(issue.projectId, fill.id));
  });

  it('finds the same, reading no more rows, as another workspace grows', async () => {
    const texts = [
      'zażółćqq',
      'alphaqq betaqq',
      'edgeqq',
      'elsewhereqq',
      'nothingqq',
      '!!!',
      'qq',
      '12 qq',
      'srch-1',
      'srch-',
      '½½½',
      '①②③',
    ];
    const reads = async () => {
      const counts: Record<string, number> = {};
      await database.db.execute(sql`analyze`);
      for (const [who, userId] of [
        ['owner', ownerId],
        ['member', memberId],
      ] as const) {
        for (const text of texts) {
          counts[`search ${who} ${text}`] = await rowsRead(() =>
            app.get(IssueSearch).search(userId, workspaceId, text, 50),
          );
          counts[`q ${who} ${text}`] = await rowsRead(() =>
            app.get(IssueReader).list(userId, workspaceId, { q: text, limit: '50' }),
          );
        }
      }
      return counts;
    };
    const before = await reads();
    expect(Object.values(before).some((count) => count > 0)).toBe(true);

    const db = database.db;
    const elsewhere = await createProject(db, { prefix: 'ELSE' });
    const words = `${queries.join(' ')} elsewhereqq`;
    await db.execute(sql`insert into ${issue} (id, project_id, number, title, description, creator_id, updated_at)
      select uuidv7(), ${elsewhere.id}, n, 'Filler zażółćqq alphaqq elsewhereqq !!!', ${words}::text, ${ownerId}, '2031-01-01'
      from generate_series(1, 5000) as n`);
    await db.execute(sql`insert into ${comment} (id, issue_id, author_id, body)
      select uuidv7(), id, ${ownerId}, ${words}::text from ${issue} where project_id = ${elsewhere.id}`);

    // Ten thousand rows more are in the database. A plan may still change by a few rows, as the statistics do.
    const after = await reads();
    const more = Object.keys(before).filter((name) => (after[name] as number) > (before[name] as number) + 10);
    expect(more.map((name) => `${name}: ${before[name]} -> ${after[name]}`)).toEqual([]);
    await agrees('owner');
    await agrees('member');
  });

  it('pages a list with `q` in every order as the list without', async () => {
    // A few values each, so pages end among equal keys and among issues with no due date.
    await database.db.execute(sql`update ${issue} set
      priority = (array['urgent', 'high', 'none'])[1 + number % 3],
      due_date = case when number % 3 = 0 then null else date '2030-01-01' + number % 4 end`);
    const reader = app.get(IssueReader);
    for (const sort of ['updated_at', 'created_at', 'priority', 'due_date'] as const) {
      for (const order of ['asc', 'desc'] as const) {
        const matching = new Set(listed('qq', 'member'));
        const all = await reader.list(memberId, workspaceId, { sort, order, limit: '100' });
        const expected = all.items.map((entry) => entry.id).filter((id) => matching.has(id));
        const paged: string[] = [];
        let cursor: string | undefined;
        do {
          const page = await reader.list(memberId, workspaceId, { q: 'qq', sort, order, limit: '3', cursor });
          paged.push(...page.items.map((entry) => entry.id));
          cursor = page.next_cursor ?? undefined;
        } while (cursor);
        expect(paged.length, `${sort} ${order}`).toBeGreaterThan(9);
        expect(paged, `${sort} ${order}`).toEqual(expected);
      }
    }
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
