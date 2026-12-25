import { syncEntities } from '@thrustq/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyPullChanges, type LocalDatabase, openLocalDatabase, type PullChanges } from '../local-db';
import {
  ANA,
  id,
  OPS,
  pull,
  remove,
  rows,
  SEC,
  TEAM,
  upsert,
  useFreshIndexedDb,
  WEB,
  WORKSPACE,
} from '../local-db/testing';
import { loadStore } from './load';
import { Store } from './store';

const ISSUE_WEB = id('d1');
const ISSUE_SEC = id('d2');
const ISSUE_WEB_TWO = id('d4');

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
]);

/** Every row on disk, per entity, sorted by ID. */
async function onDisk(db: LocalDatabase) {
  const result: Record<string, unknown[]> = {};
  for (const entity of syncEntities) result[entity] = await db[entity].orderBy('id').toArray();
  return result;
}

function inMemory(store: Store) {
  const result: Record<string, unknown[]> = {};
  for (const entity of syncEntities) {
    result[entity] = [...store.confirmed[entity].values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  }
  return result;
}

describe('applyPull', () => {
  let db: LocalDatabase;
  let store: Store;

  /** Applies a pull to disk and memory alike and checks both hold the same rows. */
  async function both(response: PullChanges) {
    await applyPullChanges(db, response, { resultMarkAtSend: 0 });
    store.batch((tx) => tx.applyPull(response));
    expect(inMemory(store)).toEqual(await onDisk(db));
  }

  beforeEach(async () => {
    useFreshIndexedDb();
    ({ db } = await openLocalDatabase(ANA, WORKSPACE));
    store = new Store();
    await both(firstSync);
  });

  it('stores a first sync like the local database', () => {
    expect(store.row('issue', ISSUE_WEB)).toEqual(rows.issue(ISSUE_WEB, WEB));
    expect(store.rows('issue_alias')).toHaveLength(3);
  });

  it('purges a lost project, everything in it and every reference to it', async () => {
    await both(pull('1057', [], { purge: { projects: [SEC] } }));
    expect(store.rows('issue').map((issue) => issue.id)).toEqual([ISSUE_WEB]);
    expect(store.unique('aliasByNumber', `${SEC}:7`)).toBeUndefined();
    expect(store.groupIds('issuesByProjectStatus', `${SEC}:todo`)).toEqual([]);
  });

  it('purges the milestones and updates of a lost project with it (#696)', async () => {
    const at = '2026-12-08T09:00:00.000Z';
    const ofSecurity = { workspace_id: WORKSPACE, project_id: SEC, created_at: at };
    await both(
      pull('1051', [
        upsert('milestone', {
          ...ofSecurity,
          id: id('f1'),
          name: 'Alpha',
          description: '',
          target_date: null,
          updated_at: at,
        }),
        upsert('project_update', {
          ...ofSecurity,
          id: id('f2'),
          author_id: ANA,
          health: 'on_track',
          body: 'Fine',
          edited_at: null,
        }),
        upsert('project_update_comment', {
          ...ofSecurity,
          id: id('f3'),
          project_update_id: id('f2'),
          author_id: ANA,
          body: 'Seen',
          edited_at: null,
        }),
        upsert('project_update_reaction', {
          ...ofSecurity,
          id: id('f4'),
          project_update_id: id('f2'),
          comment_id: id('f3'),
          user_id: ANA,
          emoji: '👍',
        }),
      ]),
    );
    await both(pull('1057', [], { purge: { projects: [SEC] } }));
    expect(store.rows('milestone')).toEqual([]);
    expect(store.rows('project_update')).toEqual([]);
    expect(store.rows('project_update_comment')).toEqual([]);
    expect(store.rows('project_update_reaction')).toEqual([]);
  });

  it('purges the documents of a lost project or team, with their comments (#710)', async () => {
    await both(
      pull('1051', [
        upsert('document', rows.document(id('f3'), { project_id: SEC })),
        upsert('document', rows.document(id('f4'), { team_id: TEAM })),
        upsert('document', rows.document(id('f5'))),
        upsert('document_comment', rows.documentComment(id('f6'), id('f3'))),
        upsert('document_comment', rows.documentComment(id('f7'), id('f4'))),
        upsert('document_comment', rows.documentComment(id('f8'), id('f5'))),
      ]),
    );
    await both(pull('1057', [], { purge: { projects: [SEC] } }));
    expect(store.rows('document')).toHaveLength(2);
    await both(pull('1058', [], { purge: { teams: [TEAM], projects: [WEB] } }));
    expect(store.rows('document').map((row) => row.id)).toEqual([id('f5')]);
    expect(store.rows('document_comment').map((row) => row.id)).toEqual([id('f8')]);
  });

  it('purges the issue templates of a lost project or team (#703)', async () => {
    await both(
      pull('1051', [
        upsert('issue_template', rows.template(id('f3'), { team_id: TEAM, project_id: SEC })),
        upsert('issue_template', rows.template(id('f4'), { team_id: TEAM })),
        upsert('issue_template', rows.template(id('f5'))),
      ]),
    );
    await both(pull('1057', [], { purge: { projects: [SEC] } }));
    expect(store.rows('issue_template').map((row) => row.id)).toEqual([id('f4'), id('f5')]);
    await both(pull('1058', [], { purge: { teams: [TEAM], projects: [WEB] } }));
    expect(store.rows('issue_template').map((row) => row.id)).toEqual([id('f5')]);
  });

  it('purges a lost team with its members and cycles', async () => {
    await both(pull('1057', [], { purge: { teams: [TEAM], projects: [WEB, SEC] } }));
    expect(store.rows('workspace')).toHaveLength(1);
    expect(store.rows('team')).toHaveLength(0);
  });

  // Views shared with a team (#444) are delivered with the team, and with the project of a view of one.
  it('purges the views shared with a lost team, the person’s own included, and keeps their personal ones', async () => {
    await both(
      pull('1050', [
        upsert('saved_view', rows.savedView(id('f1'), { shared_with_team_id: TEAM })),
        upsert('saved_view', rows.savedView(id('f2'), { user_id: id('a9'), shared_with_team_id: TEAM })),
        upsert('saved_view', rows.savedView(id('f3'))),
      ]),
    );
    await both(pull('1051', [], { purge: { teams: [TEAM] } }));
    expect(store.rows('saved_view').map((view) => view.id)).toEqual([id('f3')]);
  });

  it('purges a shared view of a lost project, and keeps the personal view of it (F19)', async () => {
    await both(
      pull('1050', [
        upsert('saved_view', rows.savedView(id('f1'), { scope: 'project', project_id: SEC, team_id: null })),
        upsert(
          'saved_view',
          rows.savedView(id('f2'), { scope: 'project', project_id: SEC, team_id: null, shared_with_team_id: TEAM }),
        ),
      ]),
    );
    await both(pull('1051', [], { purge: { projects: [SEC] } }));
    expect(store.rows('saved_view').map((view) => view.id)).toEqual([id('f1')]);
  });

  it('purges before applying changes, so an issue moved out of a lost project survives', async () => {
    await both(
      pull(
        '1057',
        [upsert('issue', rows.issue(ISSUE_SEC, WEB, 2)), upsert('comment', rows.comment(id('e1'), ISSUE_SEC))],
        {
          purge: { projects: [SEC] },
        },
      ),
    );
    expect(store.unique('issueByNumber', `${WEB}:2`)).toBe(ISSUE_SEC);
  });

  it('takes the relations of an issue along, on either end, and of a lost project, in memory as on disk', async () => {
    await both(relations);
    expect(store.rows('issue_relation')).toHaveLength(2);
    await both(pull('1057', [remove('issue', ISSUE_SEC)]));
    expect(store.rows('issue_relation').map((row) => row.id)).toEqual([id('df')]);
    await both(pull('1058', [], { purge: { projects: [WEB] } }));
    expect(store.rows('issue_relation')).toHaveLength(0);
  });

  it('takes the notifications and subscriptions of an issue along, and of a lost project, in memory as on disk', async () => {
    await both(notifications);
    expect(store.rows('notification')).toHaveLength(2);
    await both(pull('1057', [remove('issue', ISSUE_SEC)]));
    expect(store.rows('notification').map((row) => row.id)).toEqual([id('e5')]);
    expect(store.rows('issue_subscription').map((row) => row.id)).toEqual([id('e7')]);
    await both(pull('1058', [], { purge: { projects: [WEB] } }));
    expect(store.rows('notification')).toHaveLength(0);
    expect(store.rows('issue_subscription')).toHaveLength(0);
    expect(store.rows('notification_preference')).toHaveLength(1);
  });

  it('takes the rows under an issue along with its delete', async () => {
    await both(pull('1057', [remove('issue', ISSUE_SEC)]));
    expect(store.groupIds('commentsByIssue', ISSUE_SEC)).toEqual([]);
  });

  it('applies changes in order, deletes of missing rows included', async () => {
    await both(
      pull('1057', [
        remove('issue', ISSUE_WEB),
        upsert('issue', rows.issue(ISSUE_WEB, WEB, 3)),
        remove('comment', id('ff')),
        upsert('project', rows.project(OPS, 'OPS')),
        remove('issue', ISSUE_SEC),
        remove('issue', id('fe')),
      ]),
    );
    expect(store.unique('issueByNumber', `${WEB}:3`)).toBe(ISSUE_WEB);
  });
});

describe('loadStore', () => {
  it('reads the confirmed copy and becomes ready', async () => {
    useFreshIndexedDb();
    const { db } = await openLocalDatabase(ANA, WORKSPACE);
    await applyPullChanges(db, firstSync, { resultMarkAtSend: 0 });
    const store = new Store();
    await loadStore(store, db);
    expect(store.status).toBe('ready');
    expect(inMemory(store)).toEqual(await onDisk(db));
  });
});
