import { describe, expect, it } from 'vitest';
import { id, rows } from '../local-db/testing';
import type { ProjectListRow } from '../store';
import { filterProjects, NO_FILTERS, type ProjectSortKey, sortProjects } from './list';

const row = (suffix: string, name: string, extra: Partial<ProjectListRow> = {}, project = {}): ProjectListRow => ({
  project: { ...rows.project(id(suffix), 'AB'), name, ...project },
  teamName: 'Web',
  leadName: null,
  health: null,
  isTriage: false,
  done: 0,
  total: 0,
  ...extra,
});

const list = [
  row('1', 'Beta', { health: 'on_track', leadName: 'Ben', done: 1, total: 2 }, { priority: 'low', status: 'planned' }),
  row('2', 'Alpha', {}, { archived_at: '2026-12-01T00:00:00.000Z' }),
  row(
    '3',
    'Gamma',
    { health: 'off_track', leadName: 'Ana', done: 2, total: 2 },
    { priority: 'urgent', target_date: '2027-01-01', lead_id: id('a1') },
  ),
  row('4', 'Delta'),
];

const names = (shown: readonly ProjectListRow[]) => shown.map((entry) => entry.project.name);

describe('projects list', () => {
  it('leaves archived projects out until asked for', () => {
    expect(names(filterProjects(list, NO_FILTERS))).toEqual(['Beta', 'Gamma', 'Delta']);
    expect(names(filterProjects(list, { ...NO_FILTERS, archived: true }))).toHaveLength(4);
  });

  it('leaves out the place a team’s new issues land in until asked for', () => {
    const all = [...list, row('5', 'Triage', { isTriage: true })];
    expect(names(filterProjects(all, NO_FILTERS))).not.toContain('Triage');
    expect(names(filterProjects(all, { ...NO_FILTERS, triage: true }))).toContain('Triage');
  });

  it('narrows by status, health, team and lead', () => {
    expect(names(filterProjects(list, { ...NO_FILTERS, status: 'planned' }))).toEqual(['Beta']);
    expect(names(filterProjects(list, { ...NO_FILTERS, health: 'off_track' }))).toEqual(['Gamma']);
    expect(names(filterProjects(list, { ...NO_FILTERS, health: 'none' }))).toEqual(['Delta']);
    expect(names(filterProjects(list, { ...NO_FILTERS, teamId: id('99') }))).toEqual([]);
    expect(names(filterProjects(list, { ...NO_FILTERS, leadId: id('a1') }))).toEqual(['Gamma']);
    expect(names(filterProjects(list, { ...NO_FILTERS, leadId: 'none' }))).toEqual(['Beta', 'Delta']);
  });

  it.each<[ProjectSortKey, string[], string[]]>([
    ['name', ['Alpha', 'Beta', 'Delta', 'Gamma'], ['Gamma', 'Delta', 'Beta', 'Alpha']],
    // Projects with no value stand last both ways, by name.
    ['priority', ['Gamma', 'Beta', 'Alpha', 'Delta'], ['Beta', 'Gamma', 'Alpha', 'Delta']],
    ['health', ['Gamma', 'Beta', 'Alpha', 'Delta'], ['Beta', 'Gamma', 'Alpha', 'Delta']],
    ['lead', ['Gamma', 'Beta', 'Alpha', 'Delta'], ['Beta', 'Gamma', 'Alpha', 'Delta']],
    ['progress', ['Beta', 'Gamma', 'Alpha', 'Delta'], ['Gamma', 'Beta', 'Alpha', 'Delta']],
    ['target', ['Gamma', 'Alpha', 'Beta', 'Delta'], ['Gamma', 'Alpha', 'Beta', 'Delta']],
  ])('sorts by %s', (key, ascending, descending) => {
    expect(names(sortProjects(list, { key, descending: false }))).toEqual(ascending);
    expect(names(sortProjects(list, { key, descending: true }))).toEqual(descending);
  });

  it('sorts by status in the order of the statuses, and by team', () => {
    expect(names(sortProjects(list, { key: 'status', descending: false }))[3]).toBe('Beta');
    expect(names(sortProjects(list, { key: 'team', descending: false }))).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma']);
  });
});
