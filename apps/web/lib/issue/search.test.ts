import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, pull, remove, rows, WEB } from '../local-db/testing';
import { Query } from '../store';
import { KEYS, listRows, listStore, OPS_TASK } from '../store/list-fixture';
import { applyPullToStore } from '../store/pull';
import { ANA, BEN, OPS, SECURITY, sidebarRows } from '../store/sidebar-fixture';
import { Store } from '../store/store';
import { slowdown, timeCalibration } from '../testing/budget';
import { ISSUE_JUMP_LIMIT, searchIssues } from './search';
import { matchRanges, snippetAround, snippetWithRanges } from './search-snippet';

const search = (userId: string, text: string, options?: { limit?: number }, store = listStore()) =>
  searchIssues(new Query(store), userId, text, options).map((hit) => hit.key);

describe('searchIssues', () => {
  it('finds an issue by its current ID, in any case', () => {
    expect(search(BEN, 'WEB-1')).toEqual(['WEB-1']);
    expect(search(BEN, 'web-2')).toEqual(['WEB-2']);
    expect(search(BEN, '  Sec-1 ')).toEqual(['SEC-1']);
  });

  it('finds issues by the start of an ID, and by a number alone', () => {
    expect(search(BEN, 'web-').sort()).toEqual(['WEB-1', 'WEB-2']);
    expect(search(BEN, 'we')).toEqual([]);
    // The number: every project's issue 1.
    expect(search(BEN, '1').sort()).toEqual(['OLD-1', 'SEC-1', 'SITE-1', 'WEB-1']);
    expect(search(BEN, '2')).toEqual(['WEB-2']);
  });

  it('puts an exact ID before a longer one', () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: [11, 1, 12].map((number, i) => ({
          ...rows.issue(id(`d${i + 20}`), WEB, number),
          title: `Number ${number}`,
        })),
      }),
    );
    expect(search(BEN, 'web-1', undefined, store)).toEqual(['WEB-1', 'WEB-11', 'WEB-12']);
  });

  it('finds issues by words of the title, ignoring case and accents', () => {
    expect(search(BEN, 'login')).toEqual(['WEB-1']);
    expect(search(BEN, 'LOGIN')).toEqual(['WEB-1']);
    expect(search(BEN, 'the').sort()).toEqual(['WEB-1', 'WEB-2']);
    expect(search(BEN, 'quarter plan')).toEqual(['WEB-2']);
    expect(search(BEN, 'quarter xyz')).toEqual([]);
    const accented = new Store();
    accented.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: [{ ...rows.issue(id('d30'), WEB, 5), title: 'Łódź café' }],
      }),
    );
    expect(search(BEN, 'lodz cafe', undefined, accented)).toEqual(['WEB-5']);
  });

  it('ranks a title that starts with the text, then words that start, then anywhere', () => {
    const store = new Store();
    const titles = ['Fix the login', 'Login page', 'Relogin loop'];
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: titles.map((title, i) => ({ ...rows.issue(id(`d${i + 40}`), WEB, i + 1), title })),
      }),
    );
    expect(search(BEN, 'login', undefined, store)).toEqual(['WEB-2', 'WEB-1', 'WEB-3']);
  });

  it('lists the most recently updated first among equal matches', () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: [
          { ...rows.issue(id('d50'), WEB, 1), title: 'Old one', updated_at: '2026-12-01T00:00:00.000Z' },
          { ...rows.issue(id('d51'), WEB, 2), title: 'Old two', updated_at: '2026-12-09T00:00:00.000Z' },
        ],
      }),
    );
    expect(search(BEN, 'old', undefined, store)).toEqual(['WEB-2', 'WEB-1']);
  });

  it('finds nothing for an empty text', () => {
    expect(search(BEN, '')).toEqual([]);
    expect(search(BEN, '   ')).toEqual([]);
  });

  it('never lists an issue the person cannot see, though the copy holds it', () => {
    // OPS-1 is in a private project Ben is not in, APP-1 in a team he is not in: both are rows of the copy.
    expect(listRows.issue.map((row) => row.title)).toEqual(
      expect.arrayContaining(['Restore the backup', 'Ship the app']),
    );
    expect(search(BEN, 'backup')).toEqual([]);
    expect(search(BEN, 'ops-1')).toEqual([]);
    expect(search(BEN, 'app')).toEqual([]);
    // The same rows are all there for the owner.
    expect(search(ANA, 'backup')).toEqual(['OPS-1']);
    expect(search(ANA, 'app-1')).toEqual(['APP-1']);
  });

  it('lists nothing for someone who is not a current member', () => {
    expect(search(sidebarRows.user[3]?.id as string, 'login')).toEqual([]);
  });

  describe('old IDs (D4)', () => {
    // Rotate keys (SEC-1) was WEB-9 before it moved to Security; Restore the backup (OPS-1) was WEB-8, and Ben may not
    // see Ops. Both keep an alias for their current key too, as the server writes them.
    const moved = () =>
      listStore({
        issue_alias: [
          rows.alias(id('e90'), KEYS, WEB, 9),
          rows.alias(id('e91'), KEYS, SECURITY, 1),
          rows.alias(id('e92'), OPS_TASK, WEB, 8),
          rows.alias(id('e93'), OPS_TASK, OPS, 1),
        ],
      } as never);
    const found = (userId: string, text: string, store = moved()) =>
      searchIssues(new Query(store), userId, text).map((hit) => ({ key: hit.key, movedFrom: hit.movedFrom }));

    it('finds the issue by an old ID and says where it moved to', () => {
      expect(found(BEN, 'web-9')).toEqual([{ key: 'SEC-1', movedFrom: 'WEB-9' }]);
      expect(found(BEN, '  WEB-9 ')).toEqual([{ key: 'SEC-1', movedFrom: 'WEB-9' }]);
    });

    it('does not say "moved" for a current ID, including one an alias row also holds', () => {
      expect(found(BEN, 'sec-1')).toEqual([{ key: 'SEC-1', movedFrom: undefined }]);
    });

    it('puts the old ID on top and still lists the issue only once', () => {
      const store = moved();
      store.batch((tx) =>
        tx.addLayers([
          // A title that holds the old ID's text: the issue is a title hit as well as an old-ID hit.
          {
            id: 'm1',
            apply: (view) => view.put('issue', { ...(listRows.issue[1] as SyncRow<'issue'>), title: 'web-9 notes' }),
          },
        ]),
      );
      const hits = found(BEN, 'web-9', store);
      expect(hits).toEqual([{ key: 'SEC-1', movedFrom: 'WEB-9' }]);
    });

    it('needs the whole old ID, and an unknown one finds nothing', () => {
      expect(found(BEN, 'web-')).toEqual(expect.not.arrayContaining([{ key: 'SEC-1', movedFrom: 'WEB-9' }]));
      expect(found(BEN, 'web-90')).toEqual([]);
      expect(found(BEN, 'nope-9')).toEqual([]);
    });

    it('never reveals an issue the person cannot see by its old ID', () => {
      expect(found(BEN, 'web-8')).toEqual([]);
      // The owner sees every project.
      expect(found(ANA, 'web-8')).toEqual([{ key: 'OPS-1', movedFrom: 'WEB-8' }]);
    });

    it('finds nothing by an old ID once the issue left the copy', () => {
      const store = moved();
      store.batch((tx) => tx.addLayers([{ id: 'm2', apply: (view) => view.delete('issue', KEYS) }]));
      expect(found(BEN, 'web-9', store)).toEqual([]);
    });
  });

  it('finds an issue created offline, by title, with WEB-? as its ID', () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({ ...sidebarRows, issue: [{ ...rows.issue(id('d60'), WEB, 0), title: 'Drafted offline' }] }),
    );
    expect(search(BEN, 'drafted', undefined, store)).toEqual(['WEB-?']);
    expect(search(BEN, 'web-', undefined, store)).toEqual([]);
  });

  it('follows a title change and a removed issue in the copy', () => {
    const store = listStore();
    const target = listRows.issue[0] as SyncRow<'issue'>;
    expect(search(BEN, 'login', undefined, store)).toEqual(['WEB-1']);
    store.batch((tx) =>
      tx.addLayers([{ id: 'm1', apply: (view) => view.put('issue', { ...target, title: 'Fix the sign-in' }) }]),
    );
    expect(search(BEN, 'login', undefined, store)).toEqual([]);
    expect(search(BEN, 'sign-in', undefined, store)).toEqual(['WEB-1']);
    store.batch((tx) => tx.addLayers([{ id: 'm2', apply: (view) => view.delete('issue', target.id) }]));
    expect(search(BEN, 'sign-in', undefined, store)).toEqual([]);
  });

  it('returns at most the limit', () => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: Array.from({ length: 50 }, (_, i) => ({ ...rows.issue(id(`d${i + 100}`), WEB, i + 1), title: 'Same' })),
      }),
    );
    expect(search(BEN, 'same', undefined, store)).toHaveLength(ISSUE_JUMP_LIMIT);
    expect(search(BEN, 'same', { limit: 3 }, store)).toHaveLength(3);
  });
});

describe('searchIssues in descriptions and comments (#131)', () => {
  const DESC = id('d70');
  const OTHER = id('d71');
  const issue = (issueId: string, number: number, title: string, description = '', projectId = WEB) => ({
    ...rows.issue(issueId, projectId, number),
    title,
    description,
  });
  const comment = (commentId: string, issueId: string, body: string, createdAt = '2026-12-01T00:00:00.000Z') => ({
    ...rows.comment(commentId, issueId),
    body,
    created_at: createdAt,
  });
  const textStore = (extra: Record<string, unknown[]> = {}) => {
    const store = new Store();
    store.batch((tx) =>
      tx.replaceConfirmed({
        ...sidebarRows,
        issue: [
          issue(DESC, 1, 'Crash on start', 'The app crashes on iOS Safari after the splash screen.'),
          issue(OTHER, 2, 'Slow board', 'Dragging is slow.'),
        ],
        comment: [comment(id('e70'), OTHER, 'Reproduced with the Tangerine theme on a Pixel.')],
        ...extra,
      } as never),
    );
    return store;
  };
  const hits = (userId: string, text: string, store = textStore()) =>
    searchIssues(new Query(store), userId, text).map((hit) => ({
      key: hit.key,
      match: hit.match && { field: hit.match.field, snippet: hit.match.snippet },
    }));

  it('says where the words are in the snippet and in the title, to mark them', () => {
    const [hit] = searchIssues(new Query(textStore()), BEN, 'safari');
    const marks = hit?.match?.ranges.map(({ start, end }) => hit.match?.snippet.slice(start, end));
    expect(marks).toEqual(['Safari']);
    expect(hit?.titleRanges).toEqual([]);
    const [byTitle] = searchIssues(new Query(textStore()), BEN, 'CRASH');
    expect(byTitle?.titleRanges?.map(({ start, end }) => byTitle.issue.title.slice(start, end))).toEqual(['Crash']);
  });

  it('finds an issue by words of its description, with the snippet around the match', () => {
    expect(hits(BEN, 'safari')).toEqual([
      {
        key: 'WEB-1',
        match: { field: 'description', snippet: 'The app crashes on iOS Safari after the splash screen.' },
      },
    ]);
  });

  it('finds an issue by words of a comment, with the snippet from the comment', () => {
    expect(hits(BEN, 'tangerine')).toEqual([
      { key: 'WEB-2', match: { field: 'comment', snippet: 'Reproduced with the Tangerine theme on a Pixel.' } },
    ]);
  });

  it('ignores case and accents in texts, and shows the original text', () => {
    const store = textStore({
      issue: [issue(DESC, 1, 'Note', 'Zażółć gęślą jaźń: Café Łódź')],
    });
    expect(hits(BEN, 'LODZ cafe', store)).toEqual([
      { key: 'WEB-1', match: { field: 'description', snippet: 'Zażółć gęślą jaźń: Café Łódź' } },
    ]);
    expect(hits(BEN, 'zazolc', store)).toHaveLength(1);
  });

  it('needs every word, in the title, the description or one comment', () => {
    expect(hits(BEN, 'crashes xyz')).toEqual([]);
    // A word of the title and a word of the description.
    expect(hits(BEN, 'crash splash').map((hit) => hit.key)).toEqual(['WEB-1']);
    // Words of the description and of one comment together; the snippet is where the last words were found.
    expect(hits(BEN, 'dragging tangerine').map((hit) => [hit.key, hit.match?.field])).toEqual([['WEB-2', 'comment']]);
    // Words of two comments are in no single comment.
    const two = textStore({
      comment: [comment(id('e75'), OTHER, 'only mango'), comment(id('e76'), OTHER, 'only papaya')],
    });
    expect(hits(BEN, 'mango papaya', two)).toEqual([]);
    // A title word and a comment word.
    expect(hits(BEN, 'board tangerine').map((hit) => hit.key)).toEqual(['WEB-2']);
  });

  it('ranks title and ID matches above description matches above comment matches', () => {
    const store = textStore({
      issue: [
        issue(id('d72'), 1, 'Unrelated', 'The tangerine theme looks off.'),
        issue(id('d73'), 2, 'Tangerine theme', ''),
        issue(id('d74'), 3, 'Other', ''),
        issue(id('d75'), 4, 'Something else', 'nothing here'),
      ],
      comment: [comment(id('e71'), id('d74'), 'A tangerine too')],
    });
    expect(hits(BEN, 'tangerine', store).map((hit) => [hit.key, hit.match?.field])).toEqual([
      ['WEB-2', undefined],
      ['WEB-1', 'description'],
      ['WEB-3', 'comment'],
    ]);
    // A title hit has no snippet even when its description holds the word too.
    const both = textStore({ issue: [issue(id('d76'), 1, 'Tangerine', 'tangerine tangerine')] });
    expect(hits(BEN, 'tangerine', both)).toEqual([{ key: 'WEB-1', match: undefined }]);
  });

  it('puts a text match below an ID match of another issue', () => {
    const store = textStore({
      issue: [issue(id('d77'), 1, 'First', 'See web-2 for details'), issue(id('d78'), 2, 'Second', '')],
    });
    expect(hits(BEN, 'web-2', store).map((hit) => hit.key)).toEqual(['WEB-2', 'WEB-1']);
  });

  it('finds Polish words in a comment with or without the Polish letters, newest comment first', () => {
    const store = textStore({
      comment: [
        comment(id('e74'), OTHER, 'Zażółć gęślą jaźń w Łodzi', '2026-12-01T00:00:00.000Z'),
        comment(id('e75'), OTHER, 'ZAZOLC w LODZI', '2026-12-02T00:00:00.000Z'),
      ],
    });
    for (const typed of ['zażółć łodzi', 'zazolc lodzi', 'ŻÓŁĆ']) {
      expect(hits(BEN, typed, store)[0]?.match?.snippet).toBe('ZAZOLC w LODZI');
    }
    expect(hits(BEN, 'gesla', store)[0]?.match?.snippet).toBe('Zażółć gęślą jaźń w Łodzi');
  });

  it('takes the newest comment that has the words', () => {
    const store = textStore({
      comment: [
        comment(id('e72'), OTHER, 'first: tangerine', '2026-12-01T00:00:00.000Z'),
        comment(id('e73'), OTHER, 'second: tangerine', '2026-12-02T00:00:00.000Z'),
      ],
    });
    expect(hits(BEN, 'tangerine', store)[0]?.match?.snippet).toBe('second: tangerine');
  });

  it('does not look in descriptions and comments for a word of one letter, and does not need one', () => {
    expect(hits(BEN, 'f')).toEqual([]);
    expect(hits(BEN, 'af').map((hit) => hit.key)).toEqual(['WEB-1']);
    // "a" is in the description of WEB-1 or not, it neither finds nor blocks: natural phrases work.
    expect(hits(BEN, 'crashes q').map((hit) => hit.key)).toEqual(['WEB-1']);
    expect(hits(BEN, 'q crashes safari').map((hit) => hit.key)).toEqual(['WEB-1']);
    expect(hits(BEN, 'q z')).toEqual([]);
    // A title with both words is listed, above the issue whose description has the other.
    const store = textStore({
      issue: [issue(id('d90'), 1, 'Fix login bug'), issue(id('d91'), 2, 'Fix login', 'there is a bug here')],
    });
    expect(hits(BEN, 'fix a bug', store).map((hit) => [hit.key, hit.match?.field])).toEqual([
      ['WEB-1', undefined],
      ['WEB-2', 'description'],
    ]);
    // A digit or a letter that tells titles apart still does: the exact title is first.
    const numbered = textStore({
      issue: ['Sprint 3 review', 'Sprint 4 review', 'Sprint 12 review', 'Plan A', 'Plan B', 'Plan C'].map((title, i) =>
        issue(id(`d${95 + i}`), i + 1, title),
      ),
    });
    expect(hits(BEN, 'sprint 4', numbered)[0]?.key).toBe('WEB-2');
    expect(hits(BEN, 'plan b', numbered)[0]?.key).toBe('WEB-5');
    expect(hits(BEN, 'sprint 4 review', numbered)[0]?.key).toBe('WEB-2');
    // Only one-letter words: they look in titles, and a number still finds the issue.
    expect(hits(BEN, '2').map((hit) => hit.key)).toEqual(['WEB-2']);
  });

  it('shows no snippet for an old ID, which is no text match', () => {
    const store = textStore({
      issue: [issue(DESC, 1, 'Crash', 'see web-9 for details')],
      issue_alias: [rows.alias(id('e90'), DESC, WEB, 9)],
    });
    expect(hits(BEN, 'web-9', store)).toEqual([{ key: 'WEB-1', match: undefined }]);
  });

  it('follows an edited comment, a new comment and a changed description in the copy', () => {
    const store = textStore();
    const edited = comment(id('e70'), OTHER, 'Fixed in the Mango build.');
    store.batch((tx) => tx.addLayers([{ id: 'c1', apply: (view) => view.put('comment', edited) }]));
    expect(hits(BEN, 'tangerine', store)).toEqual([]);
    expect(hits(BEN, 'mango', store)).toHaveLength(1);
    // Offline: a comment still waiting to be sent is searchable too.
    store.batch((tx) =>
      tx.addLayers([{ id: 'c2', apply: (view) => view.put('comment', comment(id('e74'), DESC, 'Papaya')) }]),
    );
    expect(hits(BEN, 'papaya', store).map((hit) => hit.key)).toEqual(['WEB-1']);
    store.batch((tx) =>
      tx.addLayers([{ id: 'c3', apply: (view) => view.put('issue', issue(DESC, 1, 'Crash on start', 'Now quince.')) }]),
    );
    expect(hits(BEN, 'safari', store)).toEqual([]);
    expect(hits(BEN, 'quince', store)).toHaveLength(1);
  });

  describe('never shows what the person cannot see', () => {
    // Ops is a private project Ben is not in, and the copy still holds its issue (see the title tests above).
    const secret = (store = textStore()) => {
      store.batch((tx) =>
        tx.replaceConfirmed({
          ...sidebarRows,
          issue: [issue(id('d80'), 1, 'Quiet title', 'The vault code is in the doc.', OPS)],
          comment: [comment(id('e80'), id('d80'), 'Rotate the vault code now.')],
        } as never),
      );
      return store;
    };

    it('in the description or a comment of a private project', () => {
      const store = secret();
      expect(hits(BEN, 'vault', store)).toEqual([]);
      expect(hits(BEN, 'rotate vault', store)).toEqual([]);
      expect(hits(ANA, 'vault', store).map((hit) => [hit.key, hit.match?.field])).toEqual([['OPS-1', 'description']]);
      expect(hits(ANA, 'rotate', store).map((hit) => [hit.key, hit.match?.field])).toEqual([['OPS-1', 'comment']]);
    });

    it('when the issue moved into a private project the person is not in', () => {
      const store = textStore();
      store.batch((tx) =>
        tx.addLayers([
          {
            id: 'mv',
            apply: (view) => view.put('issue', { ...issue(DESC, 1, 'Crash on start', 'iOS Safari', OPS) }),
          },
        ]),
      );
      expect(hits(BEN, 'safari', store)).toEqual([]);
    });

    it('for a comment the pull purged, and for one that was deleted', () => {
      const store = textStore();
      expect(hits(BEN, 'tangerine', store)).toHaveLength(1);
      store.batch((tx) => applyPullToStore(tx, pull('2', [remove('comment', id('e70'))])));
      expect(hits(BEN, 'tangerine', store)).toEqual([]);
      expect(hits(BEN, 'dragging', store)).toHaveLength(1);
    });

    it('for the comments of an issue the pull deleted, or of a project it purged', () => {
      const store = textStore();
      store.batch((tx) => applyPullToStore(tx, pull('2', [remove('issue', OTHER)])));
      expect(hits(BEN, 'tangerine', store)).toEqual([]);
      expect(hits(BEN, 'dragging', store)).toEqual([]);
      const purged = textStore();
      purged.batch((tx) => applyPullToStore(tx, pull('2', [], { purge: { projects: [WEB] } })));
      expect(hits(ANA, 'tangerine', purged)).toEqual([]);
      expect(hits(ANA, 'safari', purged)).toEqual([]);
    });

    it('for someone who is not a current member', () => {
      expect(hits(sidebarRows.user[3]?.id as string, 'safari')).toEqual([]);
    });
  });
});

describe('snippetAround', () => {
  it('shows the whole text when it is short', () => {
    expect(snippetAround('Hello there', ['there'])).toBe('Hello there');
  });

  it('cuts a long text around the match, at words, with ellipses', () => {
    const text = `${'alpha beta gamma delta '.repeat(8)}NEEDLE ${'epsilon zeta eta theta '.repeat(8)}`.trim();
    const snippet = snippetAround(text, ['needle']) as string;
    expect(snippet).toContain('NEEDLE');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    expect(snippet.length).toBeLessThanOrEqual(110);
    expect(snippet).not.toMatch(/\s{2}/);
  });

  it('collapses Markdown line breaks and blank lines', () => {
    expect(snippetAround('# Title\n\n- first\n- second item', ['second'])).toBe('# Title - first - second item');
  });

  it('finds positions in the original text, with accents as one character or as two', () => {
    const text = `${'Łódź '.repeat(30)}Café au lait ${'ĄĆĘ '.repeat(30)}`.trim();
    expect(snippetAround(text, ['cafe au'])).toContain('Café au lait');
    // Decomposed (e + combining acute): the folded text is shorter than the original.
    const decomposed = text.normalize('NFD');
    expect(decomposed.length).toBeGreaterThan(text.length);
    expect(snippetAround(decomposed, ['cafe au'])).toContain('Café au lait'.normalize('NFD'));
  });

  it('shows the earliest of several words, and the start of the text when none is there', () => {
    expect(snippetAround('one two three', ['three', 'two'])).toBe('one two three');
    expect(snippetAround('one two three', ['four'])).toBe('one two three');
    expect(snippetAround(`start ${'x '.repeat(100)}`, ['four'])).toMatch(/^start x x.*…$/);
  });
});

/** The marked stretches of `text`, as text, so a test reads what the person would see marked. */
const marked = (text: string, words: string[]) =>
  matchRanges(text, words).map(({ start, end }) => text.slice(start, end));

describe('matchRanges', () => {
  it('finds a word in any case, every time it is there', () => {
    expect(marked('Billing bill BILL', ['bill'])).toEqual(['Bill', 'bill', 'BILL']);
    expect(matchRanges('Billing', ['bill'])).toEqual([{ start: 0, end: 4 }]);
  });

  it('follows the fold rules: accents and the letters without a decomposition', () => {
    expect(marked('Łódź i Ørsted, Đorđe', ['lodz', 'orsted', 'dorde'])).toEqual(['Łódź', 'Ørsted', 'Đorđe']);
    expect(marked('Ána está aquí', ['ana'])).toEqual(['Ána']);
  });

  it('keeps the combining mark of a decomposed letter inside the match', () => {
    const decomposed = 'Un café noir'.normalize('NFD');
    expect(marked(decomposed, ['cafe'])).toEqual(['café'.normalize('NFD')]);
    expect(marked(decomposed, ['caf'])).toEqual(['caf']);
    // The composed form is the same word.
    expect(marked('Un café noir', ['cafe'])).toEqual(['café']);
  });

  it('marks several words, in the order of the text', () => {
    expect(marked('Sign in fails after the reset', ['reset', 'sign'])).toEqual(['Sign', 'reset']);
  });

  it('joins overlapping and touching matches into one range', () => {
    expect(marked('Reworked', ['rework', 'work'])).toEqual(['Reworked'.slice(0, 6)]);
    expect(marked('Reworked', ['rewo', 'work'])).toEqual(['Rework']);
    expect(marked('foobar', ['foo', 'bar'])).toEqual(['foobar']);
    expect(marked('aaa', ['aa'])).toEqual(['aaa']);
    expect(marked('foo bar', ['foo', 'bar'])).toEqual(['foo', 'bar']);
  });

  it('never cuts a surrogate pair', () => {
    expect(marked('🚀launch🚀 now', ['launch'])).toEqual(['launch']);
    expect(marked('😀😀 smile', ['smile'])).toEqual(['smile']);
    expect(matchRanges('😀 smile', ['smile'])).toEqual([{ start: 3, end: 8 }]);
  });

  it('marks the characters of Markdown and markup as the text they are', () => {
    expect(marked('<img src=x onerror=alert(1)> & "quoted"', ['img', 'quoted'])).toEqual(['img', 'quoted']);
  });

  it('gives no ranges for no match, no words or an empty word', () => {
    expect(matchRanges('Hello', ['world'])).toEqual([]);
    expect(matchRanges('Hello', [])).toEqual([]);
    expect(matchRanges('Hello', [''])).toEqual([]);
    expect(matchRanges('', ['a'])).toEqual([]);
  });
});

describe('snippetWithRanges', () => {
  const at = (result: ReturnType<typeof snippetWithRanges>) =>
    result.ranges.map(({ start, end }) => result.snippet.slice(start, end));

  it('has the same snippet as snippetAround, and the ranges in it', () => {
    const text = `${'alpha beta gamma delta '.repeat(8)}NEEDLE ${'epsilon zeta eta theta '.repeat(8)}`.trim();
    const result = snippetWithRanges(text, ['needle']);
    expect(result.snippet).toBe(snippetAround(text, ['needle']));
    expect(at(result)).toEqual(['NEEDLE']);
  });

  it('finds the ranges in the collapsed text, not in the original with its line breaks', () => {
    const result = snippetWithRanges('# Title\n\n\n- first\n- Second item', ['second']);
    expect(result.snippet).toBe('# Title - first - Second item');
    expect(at(result)).toEqual(['Second']);
  });

  it('marks a match at the very start, where the snippet has no ellipsis', () => {
    const result = snippetWithRanges(`Needle ${'word '.repeat(60)}`, ['needle']);
    expect(result.snippet.startsWith('Needle')).toBe(true);
    expect(result.ranges[0]).toEqual({ start: 0, end: 6 });
  });

  it('marks a match at the end, before the closing ellipsis, and never marks the ellipsis', () => {
    const text = `${'word '.repeat(60)}needle ${'more '.repeat(5)}`.trim();
    const long = snippetWithRanges(`${text} ${'tail '.repeat(40)}`, ['needle']);
    expect(long.snippet.startsWith('…')).toBe(true);
    expect(long.snippet.endsWith('…')).toBe(true);
    expect(at(long)).toEqual(['needle']);
    const edge = snippetWithRanges(`${'word '.repeat(60)}needle`, ['needle']);
    expect(edge.snippet.endsWith('needle')).toBe(true);
    expect(edge.ranges.at(-1)?.end).toBe(edge.snippet.length);
    // The ellipsis at the start is not part of any range.
    expect(long.ranges[0]?.start).toBeGreaterThanOrEqual(1);
    expect(long.ranges.every(({ end }) => end <= long.snippet.length - 1)).toBe(true);
  });

  it('marks accents and case in the original text, and several words', () => {
    const result = snippetWithRanges('Zażółć gęślą jaźń: Café with ŁÓDŹ', ['zazolc', 'cafe', 'lodz']);
    expect(at(result)).toEqual(['Zażółć', 'Café', 'ŁÓDŹ']);
  });

  it('does not mark words of one letter, which no text matches by', () => {
    expect(at(snippetWithRanges('Fix a bug in a box', ['a', 'bug']))).toEqual(['bug']);
  });
});

describe('searchIssues with 1,000 issues', () => {
  /** A laptop needs about 1 ms for titles; descriptions and comments are folded once (a first call), the bound is generous for CI. */
  const BUDGET_MS = 50;
  const RUNS = 7;
  const LOREM = 'Steps to reproduce: open the board, drag a card over the filter, then sign in again. '.repeat(12);

  const bigRows = () => ({
    ...sidebarRows,
    issue: Array.from({ length: 1_000 }, (_, i) => ({
      ...rows.issue(id(`1${i.toString(16).padStart(5, '0')}`), WEB, i + 1),
      title: `Rework the ${['billing', 'sign-in', 'board', 'search', 'import'][i % 5]} flow, part ${i}`,
      // About 1 KB of Markdown each, and a marker word that is in one of them only.
      description: `${LOREM}${i === 777 ? ' needle ' : ''}`,
    })),
    comment: Array.from({ length: 3_000 }, (_, i) => ({
      ...rows.comment(id(`2${i.toString(16).padStart(5, '0')}`), id(`1${(i % 1_000).toString(16).padStart(5, '0')}`)),
      body: `Seen on Safari ${i}. ${'Thanks for the report, looking into it. '.repeat(5)}${i === 1_234 ? 'unicorn' : ''}`,
    })),
  });

  it('answers well within the time of a keystroke, a first call too, with descriptions and comments', () => {
    const big = bigRows();
    const store = new Store();
    store.batch((tx) => tx.replaceConfirmed(big as never));
    // Titles decide the first three; the others look in 1,000 descriptions and 3,000 comments.
    const texts = [
      'r',
      're',
      'rework',
      'rework bill',
      'web-5',
      '42',
      'zzz',
      'needle',
      'unicorn',
      'drag filter',
      'safari',
    ];
    const calibration: number[] = [];
    const first: number[] = [];
    const firstText: number[] = [];
    const warm: number[] = [];
    for (let run = 0; run < RUNS; run++) {
      calibration.push(timeCalibration());
      // A new row object each run would be a cold cache; a fresh `Query` alone doesn't clear it, so time the first
      // call on rows no earlier run has seen.
      const fresh = new Store();
      fresh.batch((tx) =>
        tx.replaceConfirmed({
          ...big,
          issue: big.issue.map((row) => ({ ...row })),
          comment: big.comment.map((row) => ({ ...row })),
        } as never),
      );
      let start = performance.now();
      searchIssues(new Query(fresh), BEN, texts[0] as string);
      first.push(performance.now() - start);
      // The first search for words only descriptions and comments have folds all of them.
      start = performance.now();
      searchIssues(new Query(fresh), BEN, 'zzz');
      firstText.push(performance.now() - start);
      start = performance.now();
      for (const text of texts) {
        searchIssues(new Query(fresh), BEN, text);
      }
      warm.push((performance.now() - start) / texts.length);
    }
    const factor = slowdown(calibration);
    console.info(
      `search over 1,000 issues with descriptions and comments: first call ${Math.min(...first).toFixed(1)} ms, first text search ${Math.min(...firstText).toFixed(1)} ms, later calls ${Math.min(...warm).toFixed(2)} ms each (bound ${BUDGET_MS * factor} ms)`,
    );
    expect(Math.min(...first)).toBeLessThan(BUDGET_MS * factor);
    expect(Math.min(...firstText)).toBeLessThan(BUDGET_MS * 3 * factor);
    expect(Math.min(...warm)).toBeLessThan(BUDGET_MS * factor);
    expect(searchIssues(new Query(store), BEN, 'rework')).toHaveLength(ISSUE_JUMP_LIMIT);
    expect(searchIssues(new Query(store), BEN, 'needle').map((hit) => hit.key)).toEqual(['WEB-778']);
    expect(searchIssues(new Query(store), BEN, 'unicorn').map((hit) => hit.key)).toEqual(['WEB-235']);
  });

  it('stays near a keystroke with the longest texts the data model allows', () => {
    // Descriptions may be 100,000 characters (data model decision 19): 300 of them is 30 MB of text.
    const filler = 'Steps to reproduce: open the board and drag a card over the filter. '.repeat(1_500);
    const make = () => ({
      ...sidebarRows,
      issue: Array.from({ length: 300 }, (_, i) => ({
        ...rows.issue(id(`3${i.toString(16).padStart(5, '0')}`), WEB, i + 1),
        title: `Long ${i}`,
        description: `${filler}${i % 2 ? ' needle ' : ' hay '}${filler}`.slice(0, 100_000),
      })),
    });
    const cold: number[] = [];
    const warm: number[] = [];
    const calibration: number[] = [];
    let listed = 0;
    for (let run = 0; run < RUNS; run++) {
      calibration.push(timeCalibration());
      const fresh = new Store();
      fresh.batch((tx) => tx.replaceConfirmed(make() as never));
      let start = performance.now();
      searchIssues(new Query(fresh), BEN, 'drag filter');
      cold.push(performance.now() - start);
      start = performance.now();
      listed = searchIssues(new Query(fresh), BEN, 'reproduce board').length;
      warm.push(performance.now() - start);
    }
    const factor = slowdown(calibration);
    console.info(
      `search over 300 issues with 100,000-character descriptions: first search ${Math.min(...cold).toFixed(1)} ms, later ${Math.min(...warm).toFixed(1)} ms`,
    );
    expect(listed).toBe(ISSUE_JUMP_LIMIT);
    expect(Math.min(...warm)).toBeLessThan(BUDGET_MS * factor);
    expect(Math.min(...cold)).toBeLessThan(BUDGET_MS * 6 * factor);
  });
});

describe('searchIssues with typed filters and typos', () => {
  it('forgives a typo and marks the word it found', () => {
    const [hit] = searchIssues(new Query(listStore()), BEN, 'lgoin');
    expect(hit?.key).toBe('WEB-1');
    expect(hit?.titleRanges).toHaveLength(1);
  });

  it('narrows by the filters typed with the words', () => {
    expect(search(BEN, 'the project:web').sort()).toEqual(['WEB-1', 'WEB-2']);
    expect(search(BEN, 'the project:nothing')).toEqual([]);
    expect(search(BEN, 'login assignee:nobody')).toEqual([]);
  });

  it('lists what the filters keep when no word is typed', () => {
    expect(search(BEN, 'project:web').sort()).toEqual(['WEB-1', 'WEB-2']);
    expect(search(BEN, 'project:')).toEqual([]);
  });
});
