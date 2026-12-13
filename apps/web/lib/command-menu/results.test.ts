import { describe, expect, it } from 'vitest';
import type { Command, CommandSource, CommandStep } from './commands';
import { matchRank, resolveResults } from './results';

const command = (id: string, title: string, extra: Partial<Command> = {}): Command => ({
  id,
  title,
  group: 'actions',
  run: () => {},
  ...extra,
});
const source = (id: string, commands: Command[], search?: CommandSource['search']): CommandSource => ({
  id,
  commands,
  search,
});
const ids = (query: string, sources: CommandSource[], step?: CommandStep) =>
  resolveResults({ sources, step, query }).flat.map((entry) => entry.id);

describe('matchRank', () => {
  it('ranks a title prefix before a word prefix before any other place', () => {
    expect(matchRank(command('a', 'Move to project'), 'mov')).toBe(0);
    expect(matchRank(command('a', 'Go to project'), 'proj')).toBe(1);
    expect(matchRank(command('a', 'Copy link', { keywords: ['url'] }), 'url')).toBe(2);
    expect(matchRank(command('a', 'Go to Web', { description: 'Platform' }), 'platf')).toBe(2);
    expect(matchRank(command('a', 'Copy link'), 'move')).toBeNull();
  });

  it('needs every word of the query, in any order, ignoring case and accents', () => {
    expect(matchRank(command('a', 'Go to project Ána'), 'ANA project')).not.toBeNull();
    expect(matchRank(command('a', 'Go to project Ana'), 'ana team')).toBeNull();
    expect(matchRank(command('a', 'Go to team Łódź'), 'lodz')).not.toBeNull();
    // A typed accent mark is not an accent: it finds nothing instead of everything.
    expect(matchRank(command('a', 'Copy link'), '^')).toBeNull();
  });
});

describe('matchRank for a command found by the start of its title only', () => {
  it('matches `assign` and `assign to me`, and not a later word', () => {
    const assign = command('assign-me', 'Assign to me', { titleStartOnly: true, keywords: ['self'] });
    expect(matchRank(assign, 'assign')).toBe(0);
    expect(matchRank(assign, 'Assign to me')).toBe(0);
    for (const query of ['me', 'to me', 'self']) expect(matchRank(assign, query)).toBeNull();
  });
});

describe('matchRank for a command that needs several words (`minQueryWords`)', () => {
  const markAll = command('mark-all', 'Mark all as seen', { titleStartOnly: true, minQueryWords: 2 });
  it('is not found by its first word or a prefix of it, which are also the start of issue titles', () => {
    for (const query of ['m', 'mark', 'marked', 'mark ']) expect(matchRank(markAll, query), query).toBeNull();
  });
  it('is found once the second word starts, and only by the start of its title', () => {
    for (const query of ['mark a', 'mark all', 'Mark all as seen']) expect(matchRank(markAll, query), query).toBe(0);
    for (const query of ['all', 'all as', 'mark r', 'seen']) expect(matchRank(markAll, query), query).toBeNull();
  });
});

describe('resolveResults', () => {
  const sources = [
    source('a', [
      command('create', 'Create issue'),
      command('go-me', 'Go to My issues', { group: 'navigation' }),
      command('team-web', 'Go to team Web', { group: 'teams', searchOnly: true }),
    ]),
  ];

  it('leaves out what is searchOnly until something is typed', () => {
    expect(ids('', sources)).toEqual(['create', 'go-me']);
    expect(ids('   ', sources)).toEqual(['create', 'go-me']);
    expect(ids('web', sources)).toEqual(['team-web']);
  });

  it('orders the groups by the table and the matches by rank within one', () => {
    const results = resolveResults({
      sources: [
        source('a', [
          command('x', 'Copy link', { keywords: ['issue'] }),
          command('y', 'Issue actions'),
          command('z', 'Go to My issues', { group: 'navigation' }),
        ]),
      ],
      query: 'issue',
    });
    expect(results.groups.map((group) => [group.label, group.commands.map((entry) => entry.id)])).toEqual([
      ['Commands', ['y', 'x']],
      ['Go to', ['z']],
    ]);
  });

  it('lists a command id once, the first registered', () => {
    const first = command('same', 'First');
    expect(ids('', [source('a', [first]), source('b', [command('same', 'Second')])])).toEqual(['same']);
    expect(resolveResults({ sources: [source('a', [first])], query: '' }).flat[0]).toBe(first);
  });

  it("adds a source's search results after the commands of their group, unfiltered", () => {
    const search = (query: string) => [command(`issue-${query}`, `WEB-1 unrelated`, { group: 'issues' })];
    const list = [source('a', [command('create', 'Create issue')]), source('issues', [], search)];
    expect(ids('', list)).toEqual(['create']);
    expect(ids('crea', list)).toEqual(['create', 'issue-crea']);
  });

  it('reads only the step inside one, with every command, and ignores searchOnly', () => {
    const step: CommandStep = {
      title: 'Go to team',
      placeholder: 'Find a team…',
      commands: [command('t1', 'Web', { searchOnly: true }), command('t2', 'Apps')],
    };
    expect(ids('', sources, step)).toEqual(['t1', 't2']);
    expect(ids('ap', sources, step)).toEqual(['t2']);
  });

  it('says "empty" only for a query that found nothing', () => {
    expect(resolveResults({ sources, query: 'zzz' }).empty).toBe(true);
    expect(resolveResults({ sources: [], query: '' }).empty).toBe(false);
    expect(resolveResults({ sources, query: 'create' }).empty).toBe(false);
  });
});

describe('resolveResults in a searching step', () => {
  const found = [command('x1', 'Found one', { group: 'issues' }), command('x2', 'Other', { group: 'issues' })];
  const searching: CommandStep = {
    title: 'Search issues',
    placeholder: 'Search issues…',
    commands: [],
    search: (text) => (text === 'zzz' ? [] : found),
  };

  it('lists nothing for an empty query, and no "No results" either', () => {
    const results = resolveResults({ sources: [], step: searching, query: '  ' });
    expect(results.flat).toEqual([]);
    expect(results.empty).toBe(false);
  });

  it('lists what the step finds as it is, without filtering it by title again', () => {
    expect(ids('moved', [], searching)).toEqual(['x1', 'x2']);
  });

  it('says "No results" when the step finds nothing, and ignores the sources of the root menu', () => {
    const root = source('a', [command('c1', 'Zzz command')], () => found);
    const results = resolveResults({ sources: [root], step: searching, query: 'zzz' });
    expect(results.flat).toEqual([]);
    expect(results.empty).toBe(true);
  });
});

describe('resolveResults with idleOnly commands', () => {
  const idle = command('i1', 'Search issues', { idleOnly: true });
  it('lists them for the empty query only', () => {
    expect(ids('', [source('a', [idle])])).toEqual(['i1']);
    expect(ids('search', [source('a', [idle])])).toEqual([]);
  });
});
