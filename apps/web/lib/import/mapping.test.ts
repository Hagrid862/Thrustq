import type { ImportPreview, SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { importStatusChoices, noPicks, progressText, SKIP, startBody, UNASSIGNED } from './mapping';

const preview: ImportPreview = {
  counts: { issues: 2, comments: 0, subIssues: 0, alreadyImported: 0, pullRequestsSkipped: 0 },
  states: [
    { key: 'a', name: 'QA', count: 1, suggested: 'in_review' },
    { key: 'b', name: 'Closed', count: 1, suggested: 'done' },
    { key: 'c', name: 'Triage', count: 1, suggested: 'triage' },
  ],
  labels: [
    { key: 'bug', name: 'bug', color: 'red', count: 1 },
    { key: 'ui', name: 'ui', color: 'blue', count: 1 },
    { key: 'old', name: 'old', color: 'blue', count: 1 },
  ],
  people: [
    { key: 'kim', name: 'Kim', count: 1, suggestedUserId: 'u1' },
    { key: 'lee', name: 'Lee', count: 1, suggestedUserId: 'u2' },
  ],
  sample: [],
};

const row = (id: string, category: string, name: string) =>
  ({ id, category, name, color: null }) as SyncRow<'team_status'>;

describe('the mapping of an import', () => {
  it('starts from the team status of the same name, else the proposed category', () => {
    const choices = importStatusChoices([row('s1', 'in_progress', 'QA'), row('s2', 'done', 'Shipped')], false);
    const body = startBody(preview, 'p1', choices, new Set(['u1']), noPicks);
    expect(body.statuses).toEqual([
      { key: 'a', status: 'in_progress', statusId: 's1' },
      { key: 'b', status: 'done', statusId: 's2' },
      // The team has no triage, and no backlog of its own here: the proposal stands.
      { key: 'c', status: 'triage' },
    ]);
    // A suggested person who can't see the project is left unassigned.
    expect(body.people).toEqual([{ key: 'kim', userId: 'u1' }]);
    expect(body.labels).toEqual([]);
  });

  it('sends what the person picked', () => {
    const choices = importStatusChoices([], true);
    const body = startBody(preview, 'p1', choices, new Set(['u1', 'u2']), {
      statuses: { a: 'canceled' },
      labels: { bug: 'label-1', ui: SKIP },
      people: { kim: UNASSIGNED, lee: 'u1' },
    });
    expect(body.statuses.map((entry) => entry.status)).toEqual(['canceled', 'done', 'triage']);
    expect(body.labels).toEqual([
      { key: 'bug', action: 'map', labelId: 'label-1' },
      { key: 'ui', action: 'skip' },
    ]);
    expect(body.people).toEqual([{ key: 'lee', userId: 'u1' }]);
  });

  it('says how far an import is', () => {
    expect(progressText(null, 'GitHub')).toEqual({ text: 'Waiting to start…', value: null });
    expect(progressText({ phase: 'reading', done: 40, total: 0 }, 'GitHub')).toEqual({
      text: 'Reading from GitHub… 40 items so far',
      value: null,
    });
    expect(progressText({ phase: 'issues', done: 1, total: 4 }, 'Linear')).toEqual({
      text: 'Importing issues: 1 of 4',
      value: 25,
    });
  });
});
