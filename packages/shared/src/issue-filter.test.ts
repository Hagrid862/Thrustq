import { describe, expect, it } from 'vitest';
import {
  compileIssueFilter,
  EMPTY_ISSUE_FILTER,
  type FilterableIssue,
  fromLegacyFilters,
  type IssueFilter,
  type IssueFilterCondition,
  isIssueFilterActive,
  issueFilterKey,
  issueFilterSchema,
  type LegacySavedViewFilters,
  legacySavedViewFiltersSchema,
  matchesIssueFilter,
  normalizeIssueFilter,
  storedFiltersToIssueFilter,
} from './issue-filter.js';
import { issuePrioritySchema } from './issue-priority.js';
import { issueStatusSchema } from './issue-status.js';

const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const ANA = id(1);
const BEN = id(2);
const WEB = id(10);
const APP = id(11);
const BUG = id(20);
const UX = id(21);

/** The fields #433 added: an issue nobody has put a date or a cycle on. */
const OTHER_FIELDS = {
  creator_id: ANA,
  due_date: null,
  cycle_id: null,
  created_at: '2026-12-01T09:00:00.000Z',
  updated_at: '2026-12-01T09:00:00.000Z',
} as const;

const issue = (over: Partial<FilterableIssue> = {}): FilterableIssue => ({
  status: 'todo',
  priority: 'high',
  assignee_id: ANA,
  project_id: WEB,
  ...OTHER_FIELDS,
  ...over,
});
const filter = (match: 'all' | 'any', ...conditions: IssueFilterCondition[]): IssueFilter => ({
  version: 2,
  match,
  conditions,
});
const noLabels = () => [] as string[];

describe('the v2 filter schema', () => {
  it('parses a filter and keeps null for "Unassigned"', () => {
    const parsed = issueFilterSchema.parse({
      version: 2,
      match: 'any',
      conditions: [
        { field: 'assignee', op: 'is_any_of', values: [null, ANA] },
        { field: 'label', op: 'is_empty' },
      ],
    });
    expect(parsed.conditions).toHaveLength(2);
    expect(parsed.conditions[0]).toEqual({ field: 'assignee', op: 'is_any_of', values: [null, ANA] });
  });

  it('refuses what is not a filter', () => {
    const parse = (value: unknown) => issueFilterSchema.safeParse(value).success;
    expect(parse({ version: 2, match: 'all', conditions: [] })).toBe(true);
    expect(parse({ version: 1, match: 'all', conditions: [] })).toBe(false);
    expect(parse({ version: 2, match: 'all', conditions: [], extra: 1 })).toBe(false);
    expect(parse({ version: 2, match: 'all', conditions: [{ field: 'status', op: 'is_any_of', values: ['x'] }] })).toBe(
      false,
    );
    expect(parse({ version: 2, match: 'all', conditions: [{ field: 'status', op: 'is_any_of', values: [] }] })).toBe(
      false,
    );
    expect(parse({ version: 2, match: 'all', conditions: [{ field: 'status', op: 'is_any_of' }] })).toBe(false);
    expect(
      parse({ version: 2, match: 'all', conditions: [{ field: 'label', op: 'is_any_of', values: [BUG, BUG] }] }),
    ).toBe(false);
    expect(
      parse({ version: 2, match: 'all', conditions: [{ field: 'status', op: 'is_empty', values: ['todo'] }] }),
    ).toBe(false);
    expect(parse({ version: 2, match: 'all', conditions: [{ field: 'due', op: 'is_empty' }] })).toBe(false);
    expect(
      parse({ version: 2, match: 'all', conditions: [{ field: 'label', op: 'starts_with', values: [BUG] }] }),
    ).toBe(false);
  });

  it('is not the MVP shape, and the MVP shape is not it', () => {
    expect(legacySavedViewFiltersSchema.safeParse({ version: 2, match: 'all', conditions: [] }).success).toBe(false);
    expect(issueFilterSchema.safeParse({ status: ['todo'] }).success).toBe(false);
    expect(issueFilterSchema.safeParse({}).success).toBe(false);
  });
});

describe('the predicate', () => {
  it('keeps everything with no condition, under all and under any', () => {
    expect(matchesIssueFilter(issue(), EMPTY_ISSUE_FILTER, noLabels)).toBe(true);
    expect(matchesIssueFilter(issue(), filter('any'), noLabels)).toBe(true);
    expect(matchesIssueFilter(issue(), filter('all'), noLabels)).toBe(true);
  });

  it('ignores a condition that wants values and has none (the MVP rule: empty filters nothing)', () => {
    const noValues = { field: 'status', op: 'is_any_of', values: [] } as unknown as IssueFilterCondition;
    expect(matchesIssueFilter(issue(), filter('any', noValues), noLabels)).toBe(true);
    expect(matchesIssueFilter(issue(), filter('all', noValues), noLabels)).toBe(true);
    // Under `any` the empty condition doesn't count as a passing one either: the real one decides.
    const real: IssueFilterCondition = { field: 'status', op: 'is_any_of', values: ['done'] };
    expect(matchesIssueFilter(issue(), filter('any', noValues, real), noLabels)).toBe(false);
    expect(isIssueFilterActive(filter('any', noValues))).toBe(false);
    expect(isIssueFilterActive(filter('any', noValues, real))).toBe(true);
  });

  it('matches "is any of" and "is none of" on each own field', () => {
    const todoHigh = issue();
    const check = (condition: IssueFilterCondition) => matchesIssueFilter(todoHigh, filter('all', condition), noLabels);
    expect(check({ field: 'status', op: 'is_any_of', values: ['todo', 'done'] })).toBe(true);
    expect(check({ field: 'status', op: 'is_none_of', values: ['todo', 'done'] })).toBe(false);
    expect(check({ field: 'status', op: 'is_none_of', values: ['done'] })).toBe(true);
    expect(check({ field: 'priority', op: 'is_any_of', values: ['urgent'] })).toBe(false);
    expect(check({ field: 'priority', op: 'is_none_of', values: ['urgent'] })).toBe(true);
    expect(check({ field: 'project', op: 'is_any_of', values: [WEB, APP] })).toBe(true);
    expect(check({ field: 'project', op: 'is_none_of', values: [WEB] })).toBe(false);
    expect(check({ field: 'assignee', op: 'is_any_of', values: [ANA] })).toBe(true);
    expect(check({ field: 'assignee', op: 'is_none_of', values: [ANA] })).toBe(false);
  });

  it('treats an unassigned issue as the value null', () => {
    const open = issue({ assignee_id: null });
    const run = (condition: IssueFilterCondition) => matchesIssueFilter(open, filter('all', condition), noLabels);
    expect(run({ field: 'assignee', op: 'is_any_of', values: [null] })).toBe(true);
    expect(run({ field: 'assignee', op: 'is_any_of', values: [ANA, null] })).toBe(true);
    expect(run({ field: 'assignee', op: 'is_any_of', values: [ANA] })).toBe(false);
    expect(run({ field: 'assignee', op: 'is_none_of', values: [null] })).toBe(false);
    expect(run({ field: 'assignee', op: 'is_none_of', values: [ANA] })).toBe(true);
    expect(run({ field: 'assignee', op: 'is_empty' })).toBe(true);
    expect(run({ field: 'assignee', op: 'is_not_empty' })).toBe(false);
  });

  it('reads labels as many: any of, none of, empty, not empty', () => {
    const labelled = (labels: string[], condition: IssueFilterCondition) =>
      matchesIssueFilter(issue(), filter('all', condition), () => labels);
    expect(labelled([BUG, UX], { field: 'label', op: 'is_any_of', values: [UX] })).toBe(true);
    expect(labelled([BUG], { field: 'label', op: 'is_any_of', values: [UX] })).toBe(false);
    expect(labelled([BUG, UX], { field: 'label', op: 'is_none_of', values: [UX] })).toBe(false);
    expect(labelled([BUG], { field: 'label', op: 'is_none_of', values: [UX] })).toBe(true);
    expect(labelled([], { field: 'label', op: 'is_none_of', values: [UX] })).toBe(true);
    expect(labelled([], { field: 'label', op: 'is_empty' })).toBe(true);
    expect(labelled([BUG], { field: 'label', op: 'is_empty' })).toBe(false);
    expect(labelled([BUG], { field: 'label', op: 'is_not_empty' })).toBe(true);
    expect(labelled([], { field: 'label', op: 'is_not_empty' })).toBe(false);
  });

  it('knows that a status, a priority and a project are never empty', () => {
    const run = (condition: IssueFilterCondition) => matchesIssueFilter(issue(), filter('all', condition), noLabels);
    expect(run({ field: 'status', op: 'is_empty' })).toBe(false);
    expect(run({ field: 'status', op: 'is_not_empty' })).toBe(true);
    expect(run({ field: 'priority', op: 'is_empty' })).toBe(false);
    expect(run({ field: 'project', op: 'is_not_empty' })).toBe(true);
  });

  it('needs every condition under all, one under any, and the same field may appear twice', () => {
    const todo: IssueFilterCondition = { field: 'status', op: 'is_any_of', values: ['todo'] };
    const urgent: IssueFilterCondition = { field: 'priority', op: 'is_any_of', values: ['urgent'] };
    const notDone: IssueFilterCondition = { field: 'status', op: 'is_none_of', values: ['done'] };
    const todoHigh = issue();
    expect(matchesIssueFilter(todoHigh, filter('all', todo, urgent), noLabels)).toBe(false);
    expect(matchesIssueFilter(todoHigh, filter('any', todo, urgent), noLabels)).toBe(true);
    expect(matchesIssueFilter(todoHigh, filter('any', urgent, notDone), noLabels)).toBe(true);
    expect(matchesIssueFilter(todoHigh, filter('all', todo, notDone), noLabels)).toBe(true);
    expect(matchesIssueFilter(issue({ status: 'done' }), filter('all', todo, notDone), noLabels)).toBe(false);
  });

  it('reads labels only when no condition on the issue itself has decided the result', () => {
    let reads = 0;
    const labelIds = () => {
      reads += 1;
      return [BUG];
    };
    const label: IssueFilterCondition = { field: 'label', op: 'is_any_of', values: [BUG] };
    const done: IssueFilterCondition = { field: 'status', op: 'is_any_of', values: ['done'] };
    const todo: IssueFilterCondition = { field: 'status', op: 'is_any_of', values: ['todo'] };

    // No label condition: never read.
    matchesIssueFilter(issue(), filter('all', todo), labelIds);
    expect(reads).toBe(0);
    // All: the status already fails, labels are not read. They come last even when listed first.
    expect(matchesIssueFilter(issue(), filter('all', label, done), labelIds)).toBe(false);
    expect(reads).toBe(0);
    expect(matchesIssueFilter(issue(), filter('all', label, todo), labelIds)).toBe(true);
    expect(reads).toBe(1);
    // Any: the status already passes.
    expect(matchesIssueFilter(issue(), filter('any', label, todo), labelIds)).toBe(true);
    expect(reads).toBe(1);
  });

  it('compiles once for many issues', () => {
    const predicate = compileIssueFilter(filter('all', { field: 'status', op: 'is_none_of', values: ['done'] }));
    expect(predicate(issue(), noLabels)).toBe(true);
    expect(predicate(issue({ status: 'done' }), noLabels)).toBe(false);
  });
});

describe('reading the MVP shape', () => {
  it('is match all with is_any_of for each field that has a value, in the panel order', () => {
    expect(
      fromLegacyFilters({
        project_ids: [WEB],
        assignee_ids: [null, ANA],
        label_ids: [BUG],
        priority: ['urgent'],
        status: ['todo', 'done'],
      }),
    ).toEqual({
      version: 2,
      match: 'all',
      conditions: [
        { field: 'status', op: 'is_any_of', values: ['todo', 'done'] },
        { field: 'priority', op: 'is_any_of', values: ['urgent'] },
        { field: 'label', op: 'is_any_of', values: [BUG] },
        { field: 'assignee', op: 'is_any_of', values: [null, ANA] },
        { field: 'project', op: 'is_any_of', values: [WEB] },
      ],
    });
  });

  it('drops a key with no values', () => {
    expect(fromLegacyFilters({})).toEqual(EMPTY_ISSUE_FILTER);
    expect(fromLegacyFilters({ status: [], label_ids: [], assignee_ids: [] })).toEqual(EMPTY_ISSUE_FILTER);
  });

  it('reads a stored value of either shape', () => {
    const v2 = filter('any', { field: 'status', op: 'is_empty' });
    expect(storedFiltersToIssueFilter(v2)).toBe(v2);
    expect(storedFiltersToIssueFilter({ status: ['todo'] }).conditions).toEqual([
      { field: 'status', op: 'is_any_of', values: ['todo'] },
    ]);
  });
});

describe('a normalized filter', () => {
  it('keeps each value once, orders statuses and priorities, drops conditions that filter nothing and repeats', () => {
    const messy = {
      version: 2,
      match: 'any',
      conditions: [
        { field: 'status', op: 'is_any_of', values: ['done', 'todo', 'done'] },
        { field: 'priority', op: 'is_any_of', values: [] },
        { field: 'status', op: 'is_any_of', values: ['todo', 'done'] },
        { field: 'label', op: 'is_empty' },
        { field: 'label', op: 'is_empty' },
      ],
    } as unknown as IssueFilter;
    expect(normalizeIssueFilter(messy)).toEqual({
      version: 2,
      match: 'any',
      conditions: [
        { field: 'status', op: 'is_any_of', values: ['todo', 'done'] },
        { field: 'label', op: 'is_empty' },
      ],
    });
  });

  it('is match all when there is at most one condition, where it makes no difference', () => {
    const one = filter('any', { field: 'label', op: 'is_empty' });
    expect(normalizeIssueFilter(one).match).toBe('all');
    expect(issueFilterKey(one)).toBe(issueFilterKey(filter('all', { field: 'label', op: 'is_empty' })));
    expect(issueFilterKey(filter('any'))).toBe(issueFilterKey(EMPTY_ISSUE_FILTER));
  });

  it('gives different keys to filters that differ in match, operator or value', () => {
    const a: IssueFilterCondition = { field: 'status', op: 'is_any_of', values: ['todo'] };
    const b: IssueFilterCondition = { field: 'priority', op: 'is_any_of', values: ['high'] };
    const keys = [
      filter('all', a, b),
      filter('any', a, b),
      filter('all', { ...a, op: 'is_none_of' }, b),
      filter('all', { ...a, values: ['done'] }, b),
    ].map(issueFilterKey);
    expect(new Set(keys).size).toBe(4);
  });
});

// Property: every MVP filter gives the same issues under v2 (#420). The oracle is the MVP predicate, as it was in
// `apps/web/lib/filters/model.ts` before this change: AND across fields, OR within one, empty fields filter nothing.
type MvpFilters = {
  status: string[];
  priority: string[];
  label: string[];
  assignee: string[];
  project: string[];
};
const NO_ASSIGNEE = 'none';

function mvpMatches(i: FilterableIssue, f: MvpFilters, labelIds: readonly string[]): boolean {
  if (f.status.length > 0 && !f.status.includes(i.status)) return false;
  if (f.priority.length > 0 && !f.priority.includes(i.priority)) return false;
  if (f.assignee.length > 0 && !f.assignee.includes(i.assignee_id ?? NO_ASSIGNEE)) return false;
  if (f.project.length > 0 && !f.project.includes(i.project_id)) return false;
  if (f.label.length > 0) return f.label.some((value) => labelIds.includes(value));
  return true;
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('property: every MVP filter gives the same issues under v2', () => {
  const statuses = issueStatusSchema.options;
  const priorities = issuePrioritySchema.options;
  const users = [ANA, BEN, id(3)];
  const projects = [WEB, APP, id(12)];
  const labels = [BUG, UX, id(22), id(23)];

  it('over 3,000 random filters and 30 random issues each', () => {
    const random = mulberry32(420);
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)] as T;
    const subset = <T>(list: readonly T[]) => {
      if (random() < 0.45) return [];
      return list.filter(() => random() < 0.4);
    };

    for (let round = 0; round < 3000; round++) {
      const mvp = {
        status: subset(statuses),
        priority: subset(priorities),
        label: subset(labels),
        // The web model spelled "Unassigned" `none`; the stored one `null`.
        assignee: subset([...users, NO_ASSIGNEE]),
        project: subset(projects),
      };
      const stored: LegacySavedViewFilters = {
        ...(mvp.status.length && { status: mvp.status as never }),
        ...(mvp.priority.length && { priority: mvp.priority as never }),
        ...(mvp.label.length && { label_ids: mvp.label }),
        ...(mvp.assignee.length && { assignee_ids: mvp.assignee.map((v) => (v === NO_ASSIGNEE ? null : v)) }),
        ...(mvp.project.length && { project_ids: mvp.project }),
      };
      expect(legacySavedViewFiltersSchema.safeParse(stored).success).toBe(true);
      const v2 = fromLegacyFilters(stored);
      expect(issueFilterSchema.safeParse(v2).success).toBe(true);
      const predicate = compileIssueFilter(v2);

      for (let n = 0; n < 30; n++) {
        const row: FilterableIssue = {
          status: pick(statuses),
          priority: pick(priorities),
          assignee_id: random() < 0.3 ? null : pick(users),
          project_id: pick(projects),
          ...OTHER_FIELDS,
        };
        const own = labels.filter(() => random() < 0.3);
        expect(predicate(row, () => own)).toBe(mvpMatches(row, mvp, own));
      }
    }
  });
});
