import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, pull, rows, WEB } from '../local-db/testing';
import { ISSUE, issueRows } from '../store/issue-fixture';
import { Query } from '../store/query';
import { BEN, DEE, SECURITY, sidebarRows } from '../store/sidebar-fixture';
import { Store } from '../store/store';
import { selectActivityLine, selectThread } from './activity';

const at = (minute: number) => `2026-12-08T10:${String(minute).padStart(2, '0')}:00.000Z`;

const event = (
  n: string,
  kind: SyncRow<'activity_event'>['kind'],
  minute: number,
  data: Record<string, unknown> = {},
  extra: Partial<SyncRow<'activity_event'>> = {},
): SyncRow<'activity_event'> => ({
  ...rows.event(id(n), ISSUE),
  kind,
  data,
  created_at: at(minute),
  ...extra,
});

const comment = (n: string, minute: number): SyncRow<'comment'> => ({
  ...rows.comment(id(n), ISSUE),
  created_at: at(minute),
});

function query(extra: Partial<Record<'activity_event' | 'activity_event_ref' | 'comment' | 'project', unknown[]>>) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, ...extra } as typeof issueRows);
    tx.setStatus('ready');
  });
  return new Query(store);
}

describe('selectThread', () => {
  it('merges comments and Activity oldest first, a comment before an entry of the same moment', () => {
    const thread = selectThread(
      query({
        comment: [comment('c1', 5), comment('c2', 30)],
        activity_event: [
          event('e1', 'issue_created', 0),
          event('e2', 'status_changed', 5),
          event('e3', 'title_changed', 20),
        ],
      }),
      ISSUE,
    );
    expect(thread).toEqual([
      { type: 'event', id: id('e1') },
      { type: 'comment', id: id('c1') },
      { type: 'event', id: id('e2') },
      { type: 'event', id: id('e3') },
      { type: 'comment', id: id('c2') },
    ]);
  });

  it('leaves out the entries a comment already shows, and keeps the deletion of one', () => {
    const thread = selectThread(
      query({
        comment: [comment('c1', 5)],
        activity_event: [
          event('e1', 'comment_created', 5, {}, { comment_id: id('c1') }),
          event('e2', 'comment_edited', 6, {}, { comment_id: id('c1') }),
          event('e3', 'comment_created', 7, {}, { comment_id: id('c9') }),
          event('e4', 'comment_deleted', 8, {}, { comment_id: id('c9') }),
        ],
      }),
      ISSUE,
    );
    expect(thread).toEqual([
      { type: 'comment', id: id('c1') },
      { type: 'event', id: id('e4') },
    ]);
  });

  it('is empty for an issue with neither', () => {
    expect(selectThread(query({}), ISSUE)).toEqual([]);
  });
});

describe('selectActivityLine', () => {
  it('gives who, what and when, and marks a former member', () => {
    const q = query({
      activity_event: [
        event('e1', 'status_changed', 1, { from: 'todo', to: 'done' }),
        event('e2', 'issue_created', 2, {}, { actor_id: DEE }),
      ],
    });
    expect(selectActivityLine(q, id('e1'))).toMatchObject({
      actor: { name: 'Ana', former: false },
      text: 'changed status from Todo to Done',
      createdAt: at(1),
    });
    expect(selectActivityLine(q, id('e2'))?.actor).toEqual({ name: 'Dee', former: true });
    expect(selectActivityLine(q, id('nope'))).toBeNull();
  });

  it('keeps the kind of a rollover, which the line shows without the person, and names the cycle it moved to', () => {
    const q = query({ activity_event: [event('e1', 'cycle_rollover', 1, { from: null, to: id('gone') })] });
    expect(selectActivityLine(q, id('e1'))).toMatchObject({
      kind: 'cycle_rollover',
      text: 'moved to the next cycle (rollover)',
    });
  });

  it('names the assignee, the label and the parent from the copy', () => {
    const q = query({
      activity_event: [
        event('e1', 'assignee_changed', 1, { from: null, to: BEN, reason: null }),
        event('e2', 'label_added', 2, { label_id: issueRows.label[0]?.id }),
        event('e3', 'parent_changed', 3, { from: null, to: ISSUE }),
      ],
    });
    expect(selectActivityLine(q, id('e1'))?.text).toBe('assigned Ben');
    expect(selectActivityLine(q, id('e2'))?.text).toBe('added the label Bug');
    expect(selectActivityLine(q, id('e3'))?.text).toBe('made the issue a sub-issue of WEB-42');
  });

  describe('a move out of or into a project the viewer cannot see', () => {
    const moved = event('e1', 'moved', 1);
    const ref = (n: string, side: 'from' | 'to', projectId: string, number: number): SyncRow<'activity_event_ref'> => ({
      ...rows.eventRef(id(n), id('e1'), projectId),
      side,
      number,
    });
    // The pull sends only the refs of projects the person sees; the project rows follow the same rule.
    const visibleProjects = sidebarRows.project.filter((project) => project.id !== SECURITY);

    it('names both projects when both are visible', () => {
      const q = query({
        project: visibleProjects,
        activity_event: [moved],
        activity_event_ref: [ref('r1', 'from', id('c5'), 9), ref('r2', 'to', WEB, 42)],
      });
      expect(selectActivityLine(q, id('e1'))?.text).toBe('moved the issue from Website (SITE-9) to Triage (WEB-42)');
    });

    it('reads "another project" for the side whose reference was never sent, and names nothing of it', () => {
      const q = query({
        project: visibleProjects,
        activity_event: [moved],
        activity_event_ref: [ref('r2', 'to', WEB, 42)],
      });
      const text = selectActivityLine(q, id('e1'))?.text;
      expect(text).toBe('moved the issue from another project to Triage (WEB-42)');
      expect(text).not.toMatch(/Security|SEC/);
    });

    it('does not read a project from a reference whose project is not in the copy', () => {
      const q = query({
        project: visibleProjects,
        activity_event: [moved],
        activity_event_ref: [ref('r1', 'from', SECURITY, 3), ref('r2', 'to', WEB, 42)],
      });
      expect(selectActivityLine(q, id('e1'))?.text).toBe('moved the issue from another project to Triage (WEB-42)');
    });

    it('turns into "another project" when a pull takes the project away', () => {
      const store = new Store();
      store.batch((tx) => {
        tx.replaceConfirmed({
          ...issueRows,
          activity_event: [moved],
          activity_event_ref: [ref('r1', 'from', SECURITY, 3), ref('r2', 'to', WEB, 42)],
        });
        tx.setStatus('ready');
      });
      expect(selectActivityLine(new Query(store), id('e1'))?.text).toBe(
        'moved the issue from Security (SEC-3) to Triage (WEB-42)',
      );
      // Losing a project purges its row and every reference to it (sync protocol, decision 30); the entry stays.
      store.batch((tx) => tx.applyPull(pull('2000', [], { purge: { projects: [SECURITY] } })));
      expect(selectActivityLine(new Query(store), id('e1'))?.text).toBe(
        'moved the issue from another project to Triage (WEB-42)',
      );
    });

    it('reads "from another project" with no reference at all', () => {
      const q = query({ project: visibleProjects, activity_event: [moved], activity_event_ref: [] });
      expect(selectActivityLine(q, id('e1'))?.text).toBe('moved the issue from another project');
    });
  });

  describe('a relation entry', () => {
    const added = event('e1', 'relation_added', 1, { type: 'blocks' });
    const other = (projectId: string, number: number): SyncRow<'activity_event_ref'> => ({
      ...rows.eventRef(id('r1'), id('e1'), projectId),
      side: 'other',
      number,
    });

    it('names the other issue by the reference the pull sent, and not at all without one', () => {
      const withRef = query({ activity_event: [added], activity_event_ref: [other(WEB, 7)] });
      expect(selectActivityLine(withRef, id('e1'))?.text).toBe('marked the issue as blocking WEB-7');
      const without = query({ activity_event: [added], activity_event_ref: [] });
      expect(selectActivityLine(without, id('e1'))?.text).toBe('marked the issue as blocking another issue');
    });

    it('does not read the other issue from a reference whose project is not in the copy', () => {
      const q = query({
        project: sidebarRows.project.filter((project) => project.id !== SECURITY),
        activity_event: [added],
        activity_event_ref: [other(SECURITY, 3)],
      });
      const text = selectActivityLine(q, id('e1'))?.text;
      expect(text).toBe('marked the issue as blocking another issue');
      expect(text).not.toMatch(/SEC/);
    });
  });

  it('names no project in any other kind of entry', () => {
    const q = query({
      activity_event: [
        event('e1', 'issue_created', 1),
        event('e2', 'status_changed', 2, { from: 'todo', to: 'done' }),
        event('e3', 'assignee_changed', 3, { from: BEN, to: null, reason: 'lost_access' }),
      ],
    });
    for (const n of ['e1', 'e2', 'e3']) {
      expect(selectActivityLine(q, id(n))?.text).not.toMatch(/Security|SEC|Triage|WEB/);
    }
  });
});
