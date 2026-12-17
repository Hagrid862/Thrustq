import { beforeEach, describe, expect, it } from 'vitest';
import { applyPullChanges, resetConfirmedCopy } from './confirmed-copy';
import { openLocalDatabase } from './open';
import { enqueueMutation, getResultMark, markMutationApplied, readQueue } from './queue';
import type { LocalDatabase } from './schema';
import { getSyncState } from './sync-state';
import { ANA, id, OPS, pull, remove, rows, SEC, TEAM, upsert, useFreshIndexedDb, WEB, WORKSPACE } from './testing';
import { uuid7 } from './uuid7';

const ISSUE_WEB = id('d1');
const ISSUE_SEC = id('d2');
const ISSUE_OPS = id('d3');
const ISSUE_WEB_TWO = id('d4');

/** Ana's first sync: WEB and SEC, an issue in each with every row under it, and an Activity ref from WEB to SEC. */
const firstSync = pull(
  '1042',
  [
    upsert('workspace', rows.workspace()),
    upsert('team', rows.team()),
    upsert('team_member', rows.teamMember(id('b3'))),
    upsert('cycle', rows.cycle(id('b4'), 1)),
    upsert('project', rows.project(WEB, 'WEB')),
    upsert('project', rows.project(SEC, 'SEC')),
    upsert('project_member', rows.projectMember(id('c5'), SEC)),
    upsert('issue', rows.issue(ISSUE_WEB, WEB)),
    upsert('issue', rows.issue(ISSUE_SEC, SEC)),
    // WEB-1 was SEC-7 once: an alias in SEC for an issue in WEB.
    upsert('issue_alias', rows.alias(id('d5'), ISSUE_WEB, WEB)),
    upsert('issue_alias', rows.alias(id('d6'), ISSUE_WEB, SEC, 7)),
    upsert('issue_alias', rows.alias(id('d7'), ISSUE_SEC, SEC)),
    upsert('issue_label', rows.issueLabel(id('d8'), ISSUE_SEC)),
    upsert('comment', rows.comment(id('e1'), ISSUE_SEC)),
    upsert('comment', rows.comment(id('e2'), ISSUE_WEB)),
    upsert('activity_event', rows.event(id('d9'), ISSUE_WEB)),
    upsert('activity_event', rows.event(id('da'), ISSUE_SEC)),
    upsert('activity_event_ref', rows.eventRef(id('db'), id('d9'), SEC)),
    upsert('activity_event_ref', rows.eventRef(id('dc'), id('da'), SEC)),
    upsert('assignment_marker', rows.marker(id('dd'), ISSUE_SEC)),
  ],
  { bootstrap: { workspace: true, teams: [TEAM], projects: [WEB, SEC] } },
);

/** WEB-1 blocks SEC-1 (across both projects), and WEB-1 is related to WEB-2 (inside WEB). */
const relations = pull('1043', [
  upsert('issue_relation', rows.issueRelation(id('de'), ISSUE_WEB, ISSUE_SEC)),
  upsert('issue', rows.issue(ISSUE_WEB_TWO, WEB, 2)),
  upsert('issue_relation', rows.issueRelation(id('df'), ISSUE_WEB, ISSUE_WEB_TWO, 'related')),
]);

/** Ana's notification and subscription for each of WEB-1 and SEC-1, and her switches, which are about no issue. */
const notifications = pull('1044', [
  upsert('notification', rows.notification(id('e5'), ISSUE_WEB)),
  upsert('notification', rows.notification(id('e6'), ISSUE_SEC)),
  upsert('issue_subscription', rows.subscription(id('e7'), ISSUE_WEB)),
  upsert('issue_subscription', rows.subscription(id('e8'), ISSUE_SEC)),
  upsert('notification_preference', rows.preference(id('e9'))),
  upsert('group_collapse', rows.collapse(id('ea'))),
]);

async function ids(db: LocalDatabase) {
  const result: Record<string, string[]> = {};
  for (const table of db.tables) {
    if (table.name === 'queue' || table.name === 'meta') continue;
    const keys = (await table.toCollection().primaryKeys()) as string[];
    if (keys.length > 0) result[table.name] = keys.sort();
  }
  return result;
}

describe('applyPullChanges', () => {
  let db: LocalDatabase;
  beforeEach(async () => {
    useFreshIndexedDb();
    ({ db } = await openLocalDatabase(ANA, WORKSPACE));
  });

  it('stores a first sync with its cursor and held sets', async () => {
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    expect(await db.issue.get(ISSUE_WEB)).toEqual(rows.issue(ISSUE_WEB, WEB));
    expect(await db.issue_alias.count()).toBe(3);
    expect(await getSyncState(db)).toMatchObject({ cursor: '1042', held: { teams: [TEAM], projects: [WEB, SEC] } });
  });

  it('purges a lost project, everything in it and every reference to it', async () => {
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    await applyPullChanges(db, pull('1057', [], { purge: { projects: [SEC] } }), { resultMarkAtSend: 0 });

    expect(await ids(db)).toEqual({
      workspace: [WORKSPACE],
      team: [TEAM],
      team_member: [id('b3')],
      cycle: [id('b4')],
      project: [WEB],
      issue: [ISSUE_WEB],
      issue_alias: [id('d5')],
      comment: [id('e2')],
      activity_event: [id('d9')],
    });
    expect((await getSyncState(db)).held).toEqual({ teams: [TEAM], projects: [WEB] });
  });

  it('purges a lost team with its members and cycles', async () => {
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    await applyPullChanges(db, pull('1057', [], { purge: { teams: [TEAM], projects: [WEB, SEC] } }), {
      resultMarkAtSend: 0,
    });
    expect(await ids(db)).toEqual({ workspace: [WORKSPACE] });
    expect((await getSyncState(db)).held).toEqual({ teams: [], projects: [] });
  });

  it('purges before applying changes, so an issue moved out of a lost project survives', async () => {
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    const moved = rows.issue(ISSUE_SEC, WEB, 2);
    await applyPullChanges(
      db,
      pull('1057', [upsert('issue', moved), upsert('comment', rows.comment(id('e1'), ISSUE_SEC))], {
        purge: { projects: [SEC] },
      }),
      { resultMarkAtSend: 0 },
    );
    expect(await db.issue.get(ISSUE_SEC)).toEqual(moved);
    expect(await db.comment.get(id('e1'))).toBeDefined();
  });

  it('takes the rows under an issue along with its delete', async () => {
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    await applyPullChanges(db, pull('1057', [remove('issue', ISSUE_SEC)]), { resultMarkAtSend: 0 });
    const left = await ids(db);
    expect(left.issue).toEqual([ISSUE_WEB]);
    expect(left.issue_alias).toEqual([id('d5'), id('d6')]);
    expect(left.comment).toEqual([id('e2')]);
    expect(left.activity_event).toEqual([id('d9')]);
    expect(left.activity_event_ref).toEqual([id('db')]);
    expect(left.issue_label).toBeUndefined();
    expect(left.assignment_marker).toBeUndefined();
  });

  it('takes the relations of a deleted issue along, whichever end it is, and keeps the others', async () => {
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    await applyPullChanges(db, relations, { resultMarkAtSend: 0 });
    expect((await ids(db)).issue_relation).toEqual([id('de'), id('df')]);
    // SEC-1 is the `related_issue_id` of one relation: it goes. WEB-1 is the `issue_id` of the other, which stays.
    await applyPullChanges(db, pull('1057', [remove('issue', ISSUE_SEC)]), { resultMarkAtSend: 0 });
    expect((await ids(db)).issue_relation).toEqual([id('df')]);
    await applyPullChanges(db, pull('1058', [remove('issue', ISSUE_WEB_TWO)]), { resultMarkAtSend: 0 });
    expect((await ids(db)).issue_relation).toBeUndefined();
  });

  it('drops a relation with the issue of a project the person lost, and keeps one inside the project they keep', async () => {
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    await applyPullChanges(db, relations, { resultMarkAtSend: 0 });
    await applyPullChanges(db, pull('1057', [], { purge: { projects: [SEC] } }), { resultMarkAtSend: 0 });
    expect((await ids(db)).issue_relation).toEqual([id('df')]);
    await applyPullChanges(db, pull('1058', [], { purge: { projects: [WEB] } }), { resultMarkAtSend: 0 });
    expect((await ids(db)).issue_relation).toBeUndefined();
  });

  it('takes the notifications and subscriptions of a deleted issue along, and keeps the switches', async () => {
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    await applyPullChanges(db, notifications, { resultMarkAtSend: 0 });
    await applyPullChanges(db, pull('1057', [remove('issue', ISSUE_SEC)]), { resultMarkAtSend: 0 });
    const left = await ids(db);
    expect(left.notification).toEqual([id('e5')]);
    expect(left.issue_subscription).toEqual([id('e7')]);
    expect(left.notification_preference).toEqual([id('e9')]);
    expect(left.group_collapse).toEqual([id('ea')]);
  });

  it('drops them with a project the person lost (P8), and keeps the ones about issues they still see', async () => {
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    await applyPullChanges(db, notifications, { resultMarkAtSend: 0 });
    await applyPullChanges(db, pull('1057', [], { purge: { projects: [SEC] } }), { resultMarkAtSend: 0 });
    expect((await ids(db)).notification).toEqual([id('e5')]);
    expect((await ids(db)).issue_subscription).toEqual([id('e7')]);
    await applyPullChanges(db, pull('1058', [], { purge: { projects: [WEB] } }), { resultMarkAtSend: 0 });
    const left = await ids(db);
    expect(left.notification).toBeUndefined();
    expect(left.issue_subscription).toBeUndefined();
    expect(left.notification_preference).toEqual([id('e9')]);
    expect(left.group_collapse).toEqual([id('ea')]);
  });

  it('applies upserts and deletes in order, and ignores deletes of rows it lacks', async () => {
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    const renamed = { ...rows.project(WEB, 'WEB'), name: 'Website' };
    await applyPullChanges(
      db,
      pull(
        '1057',
        [
          remove('comment', id('e2')),
          remove('comment', id('ee')),
          upsert('project', renamed),
          upsert('project', rows.project(OPS, 'OPS')),
          upsert('issue', rows.issue(ISSUE_OPS, OPS)),
        ],
        { bootstrap: { projects: [OPS] } },
      ),
      { resultMarkAtSend: 0 },
    );
    expect(await db.comment.get(id('e2'))).toBeUndefined();
    expect(await db.project.get(WEB)).toEqual(renamed);
    expect(await db.issue.get(ISSUE_OPS)).toBeDefined();
    expect((await getSyncState(db)).held.projects).toEqual([WEB, SEC, OPS]);
  });

  it('removes applied entries whose result arrived before the pull was sent', async () => {
    const [before, after, pending] = [uuid7(), uuid7(), uuid7()];
    for (const mutationId of [before, after, pending]) {
      await enqueueMutation(db, { mutation_id: mutationId, name: 'issue.set_status', args: {} });
    }
    await markMutationApplied(db, before, {});
    const mark = await getResultMark(db);
    await markMutationApplied(db, after, {});

    const { removedMutationIds } = await applyPullChanges(db, pull('1', []), { resultMarkAtSend: mark });
    expect(removedMutationIds).toEqual([before]);
    expect((await readQueue(db)).map((entry) => entry.mutation_id)).toEqual([after, pending]);
  });

  it('runs inTransaction last and writes nothing when anything throws', async () => {
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    const seen = await applyPullChanges(db, pull('1050', [remove('issue', ISSUE_WEB)]), {
      resultMarkAtSend: 0,
      inTransaction: async (inside) => ({
        cursor: (await getSyncState(inside)).cursor,
        issues: await inside.issue.count(),
      }),
    });
    expect(seen.result).toEqual({ cursor: '1050', issues: 1 });

    await expect(
      applyPullChanges(db, pull('1057', [remove('issue', ISSUE_SEC)], { purge: { teams: [TEAM] } }), {
        resultMarkAtSend: 0,
        inTransaction: async () => {
          throw new Error('dangling rule failed');
        },
      }),
    ).rejects.toThrow('dangling rule failed');
    expect(await db.issue.get(ISSUE_SEC)).toBeDefined();
    expect(await db.team.get(TEAM)).toBeDefined();
    expect(await getSyncState(db)).toMatchObject({ cursor: '1050', held: { teams: [TEAM] } });
  });

  it('writes nothing for a response to a pull sent from another state: an out-of-order answer', async () => {
    const sentFirst = await getSyncState(db);
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0, sentWith: sentFirst });
    const sentSecond = await getSyncState(db);
    // Two pulls sent from the same state; the later answer arrives first.
    const newer = await applyPullChanges(db, pull('1060', [remove('issue', ISSUE_WEB)]), {
      resultMarkAtSend: 0,
      sentWith: sentSecond,
    });
    const older = await applyPullChanges(db, pull('1058', [remove('issue', ISSUE_SEC)]), {
      resultMarkAtSend: 0,
      sentWith: sentSecond,
      inTransaction: async () => {
        throw new Error('must not run');
      },
    });

    expect(newer.stale).toBe(false);
    expect(older).toEqual({ stale: true, removedMutationIds: [], result: undefined });
    expect(await db.issue.get(ISSUE_SEC)).toBeDefined();
    expect((await getSyncState(db)).cursor).toBe('1060');
    // The held sets compare as sets: the same scopes in another order are the same state.
    const reordered = {
      cursor: '1060',
      held: { teams: sentSecond.held.teams, projects: [...sentSecond.held.projects].reverse() },
    };
    const next = await applyPullChanges(db, pull('1061', []), { resultMarkAtSend: 0, sentWith: reordered });
    expect(next.stale).toBe(false);
  });
});

describe('resetConfirmedCopy', () => {
  it('drops the rows, the cursor and the held sets, and keeps the queue and the client_id', async () => {
    useFreshIndexedDb();
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    const mutationId = uuid7();
    await enqueueMutation(db, { mutation_id: mutationId, name: 'issue.set_status', args: { status: 'done' } });
    const { clientId } = await getSyncState(db);

    await resetConfirmedCopy(db);

    expect(await ids(db)).toEqual({});
    expect(await getSyncState(db)).toEqual({ clientId, cursor: null, held: { teams: [], projects: [] } });
    expect((await readQueue(db)).map((entry) => entry.mutation_id)).toEqual([mutationId]);
  });
});
