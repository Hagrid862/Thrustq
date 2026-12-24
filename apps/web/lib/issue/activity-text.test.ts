import {
  type ActivityEventKind,
  activityEventKindSchema,
  jobActivityKinds,
  mutationActivityKinds,
  mutationRegistry,
} from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { type ActivityNames, activityText, dueDateLabel } from './activity-text';
import { estimateName } from './estimate';

const ANA = '01939000-0000-7000-8000-0000000000a1';
const BEN = '01939000-0000-7000-8000-0000000000a2';
const BUG = '01939000-0000-7000-8000-0000000000e1';
const PARENT = '01939000-0000-7000-8000-0000000000d3';
const CYCLE_2 = '01939000-0000-7000-8000-0000000000e2';
const CYCLE_3 = '01939000-0000-7000-8000-0000000000e3';
const MILESTONE_1 = '01939000-0000-7000-8000-0000000000f1';
const MILESTONE_2 = '01939000-0000-7000-8000-0000000000f2';

const names: ActivityNames = {
  person: (id) => ({ [ANA]: 'Ana', [BEN]: 'Ben' })[id] ?? null,
  label: (id) => (id === BUG ? 'Bug' : null),
  issueKey: (id) => (id === PARENT ? 'WEB-3' : null),
  cycle: (id) => ({ [CYCLE_2]: 'Cycle 2', [CYCLE_3]: 'Launch' })[id] ?? null,
  milestone: (id) => ({ [MILESTONE_1]: 'Alpha', [MILESTONE_2]: 'Beta' })[id] ?? null,
  estimate: (value) => estimateName('tshirt', value),
};

const text = (kind: ActivityEventKind, data: Record<string, unknown> = {}, actor = ANA) =>
  activityText({ kind, data, actor_id: actor }, names, undefined, new Date(2026, 11, 12));

describe('activityText', () => {
  it('writes the entries as the glossary does, in the past tense', () => {
    expect(text('issue_created')).toBe('created the issue');
    expect(text('status_changed', { from: 'todo', to: 'in_progress' })).toBe('changed status from Todo to In Progress');
    expect(text('priority_changed', { from: 'none', to: 'urgent' })).toBe(
      'changed priority from No priority to Urgent',
    );
    expect(text('description_changed', { version: 3 })).toBe('edited the description');
    expect(text('title_changed', { from: 'Fix login', to: 'Fix the login' })).toBe(
      'changed the title from “Fix login” to “Fix the login”',
    );
    expect(text('comment_created')).toBe('commented');
    expect(text('comment_edited')).toBe('edited a comment');
    expect(text('comment_deleted')).toBe('deleted a comment');
  });

  it('names labels, and says "a label" for one the copy does not hold', () => {
    expect(text('label_added', { label_id: BUG })).toBe('added the label Bug');
    expect(text('label_removed', { label_id: BUG })).toBe('removed the label Bug');
    expect(text('label_added', { label_id: 'gone' })).toBe('added a label');
  });

  it('reads the cycle changes: added, changed, removed, and cleared by a move, which names no cycle', () => {
    expect(text('cycle_changed', { from: null, to: CYCLE_2 })).toBe('added the issue to Cycle 2');
    expect(text('cycle_changed', { from: CYCLE_2, to: CYCLE_3 })).toBe('moved the issue from Cycle 2 to Launch');
    expect(text('cycle_changed', { from: CYCLE_3, to: null })).toBe('removed the issue from Launch');
    expect(text('cycle_changed', { from: null, to: null, reason: 'moved' })).toBe(
      'removed the issue from its cycle (moved to another team)',
    );
  });

  it('says "a cycle" for one the copy does not hold, as after a move to another team', () => {
    const gone = '01939000-0000-7000-8000-0000000000e9';
    expect(text('cycle_changed', { from: null, to: gone })).toBe('added the issue to a cycle');
    expect(text('cycle_changed', { from: gone, to: null })).toBe('removed the issue from its cycle');
    expect(text('cycle_changed', { from: gone, to: CYCLE_2 })).toBe('changed the cycle');
  });

  it('reads the estimate changes as the team reads estimates', () => {
    expect(text('estimate_changed', { from: null, to: 3 })).toBe('set the estimate to M');
    expect(text('estimate_changed', { from: 3, to: 8 })).toBe('changed the estimate from M to XL');
    expect(text('estimate_changed', { from: 8, to: null })).toBe('removed the estimate');
    expect(text('estimate_changed', {})).toBe('changed the estimate');
  });

  it('reads the milestone changes: added, moved, removed, and cleared by a move or a deletion', () => {
    expect(text('milestone_changed', { from: null, to: MILESTONE_1 })).toBe('added the issue to milestone Alpha');
    expect(text('milestone_changed', { from: MILESTONE_1, to: MILESTONE_2 })).toBe(
      'moved the issue from milestone Alpha to Beta',
    );
    expect(text('milestone_changed', { from: MILESTONE_2, to: null })).toBe('removed the issue from milestone Beta');
    expect(text('milestone_changed', { from: null, to: null, reason: 'moved' })).toBe(
      'removed the issue from its milestone (moved to another project)',
    );
    expect(text('milestone_changed', { from: MILESTONE_1, to: null, reason: 'deleted' })).toBe(
      'removed the issue from its milestone (milestone deleted)',
    );
  });

  it('says "a milestone" for one the copy does not hold', () => {
    const gone = '01939000-0000-7000-8000-0000000000f9';
    expect(text('milestone_changed', { from: null, to: gone })).toBe('added the issue to a milestone');
    expect(text('milestone_changed', { from: gone, to: null })).toBe('removed the issue from its milestone');
    expect(text('milestone_changed', { from: gone, to: MILESTONE_2 })).toBe('changed the milestone');
  });

  it('reads the rollover of a cycle by the cycle it moved to, and "the next cycle" for one the copy does not hold', () => {
    expect(text('cycle_rollover', { from: CYCLE_2, to: CYCLE_3 })).toBe('moved to Launch (rollover)');
    expect(text('cycle_rollover', { from: CYCLE_3, to: CYCLE_2 })).toBe('moved to Cycle 2 (rollover)');
    expect(text('cycle_rollover', { from: CYCLE_2, to: '01939000-0000-7000-8000-0000000000e9' })).toBe(
      'moved to the next cycle (rollover)',
    );
    expect(text('cycle_rollover', {})).toBe('moved to the next cycle (rollover)');
  });

  it('reads the assignee changes, the lost access one included', () => {
    expect(text('assignee_changed', { from: null, to: BEN, reason: null })).toBe('assigned Ben');
    expect(text('assignee_changed', { from: null, to: ANA, reason: null }, ANA)).toBe(
      'assigned the issue to themselves',
    );
    expect(text('assignee_changed', { from: BEN, to: null, reason: null })).toBe('unassigned Ben');
    expect(text('assignee_changed', { from: BEN, to: ANA, reason: null }, BEN)).toBe(
      'reassigned the issue from Ben to Ana',
    );
    expect(text('assignee_changed', { from: BEN, to: null, reason: 'lost_access' })).toBe(
      'unassigned Ben (lost access)',
    );
    expect(text('assignee_changed', { from: 'stranger', to: null, reason: 'lost_access' })).toBe(
      'unassigned someone (lost access)',
    );
  });

  it('reads the due dates as calendar days', () => {
    expect(text('due_date_changed', { from: null, to: '2026-12-20' })).toBe('set the due date to Dec 20');
    expect(text('due_date_changed', { from: '2026-12-20', to: '2027-01-02' })).toBe(
      'changed the due date from Dec 20 to Jan 2, 2027',
    );
    expect(text('due_date_changed', { from: '2026-12-20', to: null })).toBe('removed the due date');
    expect(dueDateLabel('not a date')).toBeNull();
  });

  it('reads the parent changes', () => {
    expect(text('parent_changed', { from: null, to: PARENT })).toBe('made the issue a sub-issue of WEB-3');
    expect(text('parent_changed', { from: PARENT, to: null })).toBe('removed the parent issue WEB-3');
    expect(text('parent_changed', { from: 'unknown', to: null })).toBe('removed the parent issue');
    expect(text('parent_changed', { from: PARENT, to: 'unknown' })).toBe('changed the parent issue');
  });

  it('still reads when the data is missing or odd', () => {
    expect(text('title_changed', {})).toBe('changed the title');
    expect(text('status_changed', { from: 7, to: 'nonsense' })).toBe('changed status');
    expect(text('due_date_changed', { to: 5 })).toBe('removed the due date');
  });

  describe('a relation', () => {
    const relation = (kind: 'relation_added' | 'relation_removed', type: unknown, key: string | null) =>
      activityText({ kind, data: { type }, actor_id: ANA }, names, {
        from: null,
        to: null,
        other: key ? { project: 'Web', key } : null,
      });

    it('reads each side of the relation, with the other issue by its key', () => {
      expect(relation('relation_added', 'blocks', 'WEB-12')).toBe('marked the issue as blocking WEB-12');
      expect(relation('relation_added', 'blocked_by', 'WEB-12')).toBe('marked the issue as blocked by WEB-12');
      expect(relation('relation_added', 'related', 'WEB-12')).toBe('related the issue to WEB-12');
      expect(relation('relation_added', 'duplicate_of', 'WEB-12')).toBe('marked the issue as a duplicate of WEB-12');
      expect(relation('relation_added', 'duplicated_by', 'WEB-12')).toBe('marked WEB-12 as a duplicate of the issue');
      expect(relation('relation_removed', 'blocks', 'WEB-12')).toBe('removed the relation “blocks WEB-12”');
      expect(relation('relation_removed', 'duplicated_by', 'WEB-12')).toBe(
        'removed the relation “duplicated by WEB-12”',
      );
    });

    it('says "another issue" when the person holds no reference for the other side, and names nothing of it', () => {
      expect(relation('relation_added', 'blocks', null)).toBe('marked the issue as blocking another issue');
      expect(relation('relation_removed', 'related', null)).toBe('removed the relation “related to another issue”');
    });

    it('still reads when the type is one this build does not know', () => {
      expect(relation('relation_added', 'something', 'WEB-12')).toBe('added a relation');
      expect(relation('relation_removed', undefined, 'WEB-12')).toBe('removed a relation');
    });
  });

  describe('a move', () => {
    const move = (ends: Parameters<typeof activityText>[2]) =>
      activityText({ kind: 'moved', data: {}, actor_id: ANA }, names, ends);

    it('names both projects when the person sees both', () => {
      expect(move({ from: { project: 'Web', key: 'WEB-12' }, to: { project: 'Mobile', key: 'APP-7' } })).toBe(
        'moved the issue from Web (WEB-12) to Mobile (APP-7)',
      );
    });

    it('says "another project" for a side the person has no reference for, and names nothing of it', () => {
      const hidden = move({ from: null, to: { project: 'Mobile', key: 'APP-7' } });
      expect(hidden).toBe('moved the issue from another project to Mobile (APP-7)');
      expect(move({ from: { project: 'Web', key: 'WEB-12' }, to: null })).toBe(
        'moved the issue from Web (WEB-12) to another project',
      );
      expect(move({ from: null, to: null })).toBe('moved the issue from another project');
    });
  });
});

describe('the Activity wording and the mutation registry', () => {
  /** One entry per kind with every value filled in: a sentence that prints "undefined" or an ID shows here. */
  const samples: Record<ActivityEventKind, Record<string, unknown>> = {
    issue_created: {},
    title_changed: { from: 'Old', to: 'New' },
    description_changed: { version: 2 },
    status_changed: { from: 'todo', to: 'done' },
    priority_changed: { from: 'low', to: 'high' },
    assignee_changed: { from: ANA, to: BEN, reason: null },
    label_added: { label_id: BUG },
    label_removed: { label_id: BUG },
    due_date_changed: { from: '2026-12-01', to: '2026-12-02' },
    parent_changed: { from: null, to: PARENT },
    cycle_changed: { from: null, to: CYCLE_2 },
    milestone_changed: { from: null, to: MILESTONE_1 },
    estimate_changed: { from: 1, to: 5 },
    cycle_rollover: { from: CYCLE_2, to: CYCLE_3 },
    moved: {},
    relation_added: { type: 'blocks' },
    relation_removed: { type: 'blocked_by' },
    comment_created: {},
    comment_edited: {},
    comment_deleted: {},
    archived: {},
    unarchived: {},
    deleted: {},
    restored: {},
    comment_resolved: {},
    comment_unresolved: {},
  };

  it('has a readable sentence for every mutation type of the registry', () => {
    const checked = new Set<string>();
    for (const name of mutationRegistry.names) {
      for (const kind of mutationActivityKinds[name]) {
        const sentence = text(kind, samples[kind]);
        checked.add(kind);
        expect(sentence, `${name} writes ${kind}`).toMatch(/^[a-z][^<>{}]+$/);
        expect(sentence).not.toMatch(/undefined|null|\[object|[0-9a-f]{8}-[0-9a-f]{4}/);
      }
    }
    // The kinds a job writes (the rollover) have no mutation, so they are checked here with the same rules.
    for (const kind of jobActivityKinds) {
      const sentence = text(kind, samples[kind]);
      checked.add(kind);
      expect(sentence, `a job writes ${kind}`).toMatch(/^[a-z][^<>{}]+$/);
      expect(sentence).not.toMatch(/undefined|null|\[object|[0-9a-f]{8}-[0-9a-f]{4}/);
    }
    // Every kind a mutation or a job can write was checked, and every kind there is belongs to one of them.
    expect([...checked].sort()).toEqual([...activityEventKindSchema.options].sort());
  });

  it('gives each kind its own sentence', () => {
    const sentences = activityEventKindSchema.options.map((kind) => text(kind, samples[kind]));
    expect(new Set(sentences).size).toBe(sentences.length);
  });
});
