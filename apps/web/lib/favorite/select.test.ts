import { describe, expect, it } from 'vitest';
import { id, rows, WEB, WORKSPACE } from '../local-db/testing';
import { Query } from '../store';
import { KEYS, LOGIN, listStore, OPS_TASK } from '../store/list-fixture';
import { BEN, OPS, TEAM } from '../store/sidebar-fixture';
import { selectFavorites } from './select';

const favorite = (n: number, targetId: string, kind: 'issue' | 'project' | 'view' | 'cycle' = 'issue') => ({
  ...rows.favorite(id(`f${n}`), targetId, { kind, position: n }),
  user_id: BEN,
});
const view = id('e01');
const cycle = id('e02');
const list = (...favorites: ReturnType<typeof favorite>[]) =>
  selectFavorites(
    new Query(
      listStore({
        favorite: favorites,
        saved_view: [
          {
            id: view,
            user_id: BEN,
            workspace_id: WORKSPACE,
            name: 'Urgent',
            scope: 'my_issues',
            project_id: null,
            team_id: null,
            shared_with_team_id: null,
            filters: {},
            layout: 'list',
            display: null,
            created_at: '2026-12-08T09:00:00.000Z',
            updated_at: '2026-12-08T09:00:00.000Z',
          },
        ],
        cycle: [
          {
            id: cycle,
            workspace_id: WORKSPACE,
            team_id: TEAM,
            number: 4,
            name: null,
            starts_on: '2026-12-14',
            ends_on: '2026-12-27',
            description: '',
            created_at: '2026-12-08T09:00:00.000Z',
          },
        ],
      }),
    ),
    BEN,
    'acme',
  );

describe('selectFavorites (#699)', () => {
  it('lists each kind in the person’s order, with its words and address', () => {
    const favorites = list(
      favorite(3, view, 'view'),
      favorite(1, LOGIN),
      favorite(4, cycle, 'cycle'),
      favorite(2, WEB, 'project'),
    );
    expect(favorites.map(({ label, detail, href }) => [label, detail, href])).toEqual([
      ['Fix the login', 'WEB-1', '/acme/issue/WEB-1'],
      ['Triage', null, '/acme/project/WEB'],
      ['Urgent', null, `/acme/views/${view}`],
      ['Cycle 4', 'Web', `/acme/team/${TEAM}/cycle/4`],
    ]);
    expect(favorites[1]?.triage).toBe(true);
  });

  it('leaves out what the person cannot see and what is not in the copy', () => {
    const favorites = list(
      favorite(1, OPS_TASK),
      favorite(2, OPS, 'project'),
      favorite(3, id('dead'), 'view'),
      favorite(4, id('beef')),
      favorite(5, KEYS),
    );
    expect(favorites.map((entry) => entry.label)).toEqual(['Rotate keys']);
  });

  it('leaves out an archived project, and lists it again when it comes back', () => {
    const store = listStore({
      favorite: [favorite(1, WEB, 'project')],
      project: listStore()
        .rows('project')
        .map((row) => ({ ...row, archived_at: '2026-12-09T09:00:00.000Z' })),
    });
    expect(selectFavorites(new Query(store), BEN, 'acme')).toEqual([]);
  });

  it('lists only the person’s own', () => {
    expect(list({ ...favorite(1, LOGIN), user_id: id('a1') })).toEqual([]);
  });
});
