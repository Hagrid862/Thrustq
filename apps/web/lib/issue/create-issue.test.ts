// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, WEB } from '../local-db/testing';
import { Query } from '../store';
import { ANA, APPS, BEN, CAL, OPS, SECURITY, sidebarStore, WEBSITE } from '../store/sidebar-fixture';
import { clearToasts, getToasts } from '../toast';
import {
  announceCreated,
  assigneeAfterMove,
  canPickProject,
  createArgs,
  type Draft,
  defaultProject,
  emptyDraft,
  hasContent,
  nextDraft,
  readLastProject,
  titleProblem,
  writeLastProject,
} from './create-issue';

const query = () => new Query(sidebarStore());

describe('draft', () => {
  const initial = emptyDraft(WEB);

  it('has no content until something is typed or chosen', () => {
    expect(hasContent(initial, initial)).toBe(false);
    expect(hasContent({ ...initial, title: '  ' }, initial)).toBe(false);
    expect(hasContent({ ...initial, projectId: SECURITY }, initial)).toBe(false);
    expect(hasContent({ ...initial, title: 'Fix' }, initial)).toBe(true);
    expect(hasContent({ ...initial, cycleId: id('e3') }, initial)).toBe(true);
    expect(hasContent({ ...initial, description: 'Steps' }, initial)).toBe(true);
    expect(hasContent({ ...initial, priority: 'high' }, initial)).toBe(true);
    expect(hasContent({ ...initial, assigneeId: BEN }, initial)).toBe(true);
    expect(hasContent({ ...initial, labelIds: [id('e1')] }, initial)).toBe(true);
  });

  it('does not count the status the opener set', () => {
    const fromColumn = emptyDraft(WEB, 'in_progress');
    expect(hasContent(fromColumn, fromColumn)).toBe(false);
    expect(hasContent({ ...fromColumn, status: 'done' }, fromColumn)).toBe(true);
  });

  it('judges the title: empty, too long, fine', () => {
    expect(titleProblem('   ')).toBe('empty');
    expect(titleProblem('a'.repeat(256))).toBe('long');
    expect(titleProblem(`  ${'a'.repeat(255)}  `)).toBeNull();
    // An emoji counts once, as on the server: 200 of them are 400 UTF-16 units and still fit.
    expect(titleProblem('😀'.repeat(200))).toBeNull();
    expect(titleProblem('😀'.repeat(256))).toBe('long');
  });
});

describe('nextDraft', () => {
  it('keeps what the next issue shares and drops what was this one', () => {
    const draft: Draft = {
      ...emptyDraft(WEB, 'todo'),
      title: 'Fix',
      description: 'How',
      priority: 'high',
      dueDate: '2026-12-31',
      estimate: 3,
      relations: [{ action: 'related', issueId: id('d2') }],
    };
    expect(nextDraft(draft)).toEqual({ ...draft, title: '', description: '', relations: [] });
  });

  it('counts a chosen date, parent or relation as content', () => {
    const initial = emptyDraft(WEB);
    expect(hasContent({ ...initial, dueDate: '2026-12-31' }, initial)).toBe(true);
    expect(hasContent({ ...initial, parentId: id('d1') }, initial)).toBe(true);
    expect(hasContent({ ...initial, relations: [{ action: 'related', issueId: id('d2') }] }, initial)).toBe(true);
  });
});

describe('createArgs', () => {
  const issueId = id('d9');

  it('sends only the project and the trimmed title for an untouched form', () => {
    expect(createArgs({ ...emptyDraft(WEB), title: '  Fix the login ' }, issueId)).toEqual({
      id: issueId,
      project_id: WEB,
      title: 'Fix the login',
    });
  });

  it('sends every field the person set', () => {
    const args = createArgs(
      {
        title: 'Fix',
        description: '## Steps\n',
        projectId: SECURITY,
        status: 'todo',
        priority: 'urgent',
        assigneeId: BEN,
        labelIds: [id('e1'), id('e2')],
        cycleId: id('e3'),
        milestoneId: id('e4'),
        dueDate: '2026-12-31',
        estimate: 5,
        parentId: id('d1'),
        // Sent after the issue, as mutations of their own.
        relations: [{ action: 'related', issueId: id('d2') }],
      },
      issueId,
    );
    expect(args).toEqual({
      id: issueId,
      project_id: SECURITY,
      title: 'Fix',
      description: '## Steps\n',
      status: 'todo',
      priority: 'urgent',
      assignee_id: BEN,
      label_ids: [id('e1'), id('e2')],
      cycle_id: id('e3'),
      milestone_id: id('e4'),
      due_date: '2026-12-31',
      estimate: 5,
      parent_id: id('d1'),
    });
  });

  it('leaves out a description of only spaces', () => {
    expect(createArgs({ ...emptyDraft(WEB), title: 'A', description: ' \n ' }, issueId)).not.toHaveProperty(
      'description',
    );
  });
});

describe('defaultProject (F7)', () => {
  it('prefers the project that is open, whatever the case of the address', () => {
    expect(defaultProject(query(), ANA, { openProjectPrefix: 'web', lastProjectId: SECURITY })?.id).toBe(WEB);
  });

  it('then the last project the person created an issue in', () => {
    expect(defaultProject(query(), ANA, { lastProjectId: WEBSITE })?.id).toBe(WEBSITE);
  });

  it('then the Triage project of the first team by name', () => {
    expect(defaultProject(query(), ANA, {})?.id).toBe(APPS);
    expect(defaultProject(query(), BEN, {})?.id).toBe(WEB);
  });

  it('skips a project the person can no longer see', () => {
    // Ops is private and Ben is not in it; an open address or a remembered ID of it must not be used.
    expect(defaultProject(query(), BEN, { openProjectPrefix: 'OPS', lastProjectId: OPS })?.id).toBe(WEB);
    expect(defaultProject(query(), BEN, { lastProjectId: 'gone' })?.id).toBe(WEB);
  });

  it('is null for someone in no team', () => {
    expect(defaultProject(query(), CAL, {})).toBeNull();
  });
});

describe('project rules', () => {
  it('knows which projects a person can pick', () => {
    expect(canPickProject(query(), BEN, SECURITY)).toBe(true);
    expect(canPickProject(query(), BEN, OPS)).toBe(false);
    expect(canPickProject(query(), ANA, OPS)).toBe(true);
  });

  it('keeps an assignee who sees the new project and clears one who does not', () => {
    expect(assigneeAfterMove(query(), WEBSITE, BEN)).toBe(BEN);
    expect(assigneeAfterMove(query(), OPS, BEN)).toBeNull();
    expect(assigneeAfterMove(query(), OPS, null)).toBeNull();
  });
});

describe('last project', () => {
  beforeEach(() => window.localStorage.clear());

  it('is remembered per workspace', () => {
    expect(readLastProject('w1')).toBeNull();
    writeLastProject('w1', WEB);
    expect(readLastProject('w1')).toBe(WEB);
    expect(readLastProject('w2')).toBeNull();
  });

  it('survives storage that throws', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readLastProject('w1')).toBeNull();
    expect(() => writeLastProject('w1', WEB)).not.toThrow();
    spy.mockRestore();
    set.mockRestore();
  });
});

describe('announceCreated', () => {
  const open = vi.fn();
  const clear = clearToasts;
  beforeEach(() => {
    vi.useFakeTimers();
    open.mockReset();
    clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    clear();
  });

  const handle = (settled: Promise<never> | Promise<unknown>) =>
    ({ mutationId: id('f9'), settled }) as Parameters<typeof announceCreated>[0];

  it('names the issue with the number the server gave, and Open goes to its ID', async () => {
    await announceCreated(handle(Promise.resolve({ status: 'applied', result: { number: 43 } })), {
      prefix: 'WEB',
      open,
    });
    const [entry] = getToasts();
    expect(entry?.text).toBe('WEB-43 created');
    entry?.action?.onClick();
    expect(open).toHaveBeenCalledWith('WEB-43');
  });

  it('says WEB-? when the answer is not there in time, and Open then uses the UUID', async () => {
    const pending = announceCreated(handle(new Promise(() => {})), { prefix: 'WEB', open }, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    await pending;
    const [entry] = getToasts();
    expect(entry?.text).toBe('WEB-? created');
    entry?.action?.onClick();
    expect(open).toHaveBeenCalledWith(null);
  });

  it('says nothing when the server refused it (the engine tells that)', async () => {
    await announceCreated(
      handle(Promise.resolve({ status: 'rejected', code: 'not_found', message: 'x', retryable: false })),
      { prefix: 'WEB', open },
    );
    expect(getToasts()).toHaveLength(0);
  });
});
