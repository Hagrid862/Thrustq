import { describe, expect, it } from 'vitest';
import { ESTIMATE_SCALE_VALUES as SHARED_SCALES } from '../../../packages/shared/src/estimate.ts';
import { TEAM_STATUS_NAME_MAX, TEAM_STATUSES_MAX } from '../../../packages/shared/src/team-status.ts';
import {
  ESTIMATE_SCALE_VALUES,
  estimateOnScale,
  hasPlannedStatus,
  STATUS_NAME_MAX,
  STATUSES_MAX,
  statusFits,
  statusKey,
} from './teams.ts';

describe('what depends on the team', () => {
  it('has the scales and the name limit of packages/shared', () => {
    expect(ESTIMATE_SCALE_VALUES).toEqual(SHARED_SCALES);
    expect(STATUS_NAME_MAX).toBe(TEAM_STATUS_NAME_MAX);
    expect(STATUSES_MAX).toBe(TEAM_STATUSES_MAX);
  });

  it('sends an estimate only when the scale has it', () => {
    expect(estimateOnScale('fibonacci', 5)).toBe(5);
    expect(estimateOnScale('fibonacci', 4)).toBeUndefined();
    expect(estimateOnScale('none', 1)).toBeUndefined();
    expect(estimateOnScale(undefined, 1)).toBeUndefined();
    expect(estimateOnScale('linear', undefined)).toBeUndefined();
  });

  it('lets a status of another open category stand, never a closed one for an open one', () => {
    expect(statusFits('in_review', 'in_progress')).toBe(true);
    expect(statusFits('done', 'canceled')).toBe(false);
    expect(statusFits('done', 'todo')).toBe(false);
    const planned = { status: 'in_progress', statusName: 'In review' };
    expect(hasPlannedStatus(planned, { status: 'in_review', status_name: 'In Review' })).toBe(true);
    expect(hasPlannedStatus(planned, { status: 'in_review', status_name: 'QA' })).toBe(false);
    expect(hasPlannedStatus(planned, { status: 'done', status_name: 'In Review' })).toBe(false);
  });

  it('compares status names ignoring case, spaces and punctuation', () => {
    expect(statusKey('To Do')).toBe(statusKey('todo'));
    expect(statusKey('Cancelled')).toBe(statusKey('Canceled'));
    expect(statusKey('In-Review')).toBe(statusKey('in review'));
    expect(statusKey('QA')).not.toBe(statusKey('Q'));
    expect(statusKey('✅')).toBe('✅');
    expect(new Set(['C', 'C#', 'C++', 'QA +', 'QA -'].map(statusKey)).size).toBe(5);
  });
});
