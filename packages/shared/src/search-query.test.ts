import { describe, expect, it } from 'vitest';
import { fold, makeSearchEntry, searchNeedle, TYPO_COMMENT_RANK, TYPO_TITLE_RANK, typoMatch } from './issue-search.js';
import { parseSearchQuery, type SearchCatalog, searchFilter } from './search-query.js';

const catalog: SearchCatalog = {
  userId: 'me',
  members: [
    { id: 'u1', name: 'Zoë Żak', email: 'zoe@example.com' },
    { id: 'u2', name: 'Adam Nowak', email: 'an@example.com' },
  ],
  labels: [
    { id: 'l1', name: 'Needs design' },
    { id: 'l2', name: 'bug' },
  ],
  projects: [{ id: 'p1', name: 'Website', prefix: 'WEB' }],
  teamStatuses: [{ id: 's1', name: 'QA' }],
};

const filterOf = (typed: string) => searchFilter(parseSearchQuery(typed), catalog);
const nothing = '00000000-0000-0000-0000-000000000000';

describe('parseSearchQuery', () => {
  it('splits filters from words', () => {
    expect(parseSearchQuery('login status:done label:"Needs design",bug page project:WEB')).toEqual({
      text: 'login page',
      filters: { status: ['done'], label: ['Needs design', 'bug'], project: ['WEB'] },
    });
  });

  it('keeps other words with a colon, and drops a filter with no value yet', () => {
    expect(parseSearchQuery('TODO: fix re:label:x status:')).toEqual({ text: 'TODO: fix re:label:x', filters: {} });
  });
});

describe('searchFilter', () => {
  it('reads statuses, people, labels and projects by name', () => {
    expect(filterOf('assignee:me,zak,none')?.conditions).toEqual([
      { field: 'assignee', op: 'is_any_of', values: ['me', 'u1', null] },
    ]);
    expect(filterOf('label:needs-design project:webs')?.conditions).toEqual([
      { field: 'label', op: 'is_any_of', values: ['l1'] },
      { field: 'project', op: 'is_any_of', values: ['p1'] },
    ]);
    expect(filterOf('status:in-progress,qa')?.groups).toEqual([
      {
        match: 'any',
        conditions: [
          { field: 'status', op: 'is_any_of', values: ['in_progress'] },
          { field: 'team_status', op: 'is_any_of', values: ['s1'] },
        ],
      },
    ]);
  });

  it('finds nothing for a name nobody has', () => {
    expect(filterOf('assignee:nobody')?.conditions).toEqual([
      { field: 'assignee', op: 'is_any_of', values: [nothing] },
    ]);
    expect(filterOf('status:zzz')?.groups?.[0]?.conditions).toEqual([
      { field: 'team_status', op: 'is_any_of', values: [nothing] },
    ]);
    expect(filterOf('plain words')).toBeNull();
  });
});

describe('typoMatch', () => {
  const match = (title: string, typed: string, description = '', comments: string[] = []) =>
    typoMatch(
      description,
      makeSearchEntry(title, 'WEB', 'WEB-1'),
      searchNeedle(typed) as NonNullable<ReturnType<typeof searchNeedle>>,
      comments.map((text) => ({ text, folded: fold(text) })),
    );

  it('forgives a wrong, missing, extra or swapped letter in a title', () => {
    for (const typed of ['lpgin', 'lgin', 'loggin', 'lgoin', 'ogin']) {
      expect(match('Login page', typed), typed).toMatchObject({
        rank: TYPO_TITLE_RANK,
        titleWords: [expect.any(String)],
      });
    }
    expect(match('Zażółć gęślą jaźń', 'zazolc gesal')?.rank).toBe(TYPO_TITLE_RANK);
  });

  it('forgives none in a short word, a number or a key, and not two', () => {
    expect(match('Fix it', 'fxi')).toBeNull();
    expect(match('Sprint 2024', '2025x')).toBeNull();
    expect(match('Login page', 'lpgim')).toBeNull();
    expect(match('The fox', 'foxy')).toBeNull();
  });

  it('forgives a typo in a description or a comment only in a longer word', () => {
    expect(match('Title', 'redirct', 'the redirect loops')?.text?.words).toEqual(['redirect']);
    expect(match('Title', 'lopos', 'the redirect loops')).toBeNull();
    expect(match('Title', 'sessoin', '', ['the session ends'])?.rank).toBe(TYPO_COMMENT_RANK);
  });
});
