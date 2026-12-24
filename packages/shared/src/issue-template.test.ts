import { describe, expect, it } from 'vitest';
import {
  createIssueTemplateSchema,
  describeRepeat,
  firstOccurrenceOnOrAfter,
  lastOccurrenceOnOrBefore,
  nextRepeatDate,
  occurrenceOn,
  type TemplateRepeat,
} from './issue-template.js';

const monthly: TemplateRepeat = { unit: 'month', every: 1, from: '2027-01-31' };
const fortnightly: TemplateRepeat = { unit: 'week', every: 2, from: '2027-01-04' };

describe('the dates of a schedule', () => {
  it('counts from the first day, so a short month doesn’t move the ones after it', () => {
    expect([0, 1, 2, 3].map((n) => occurrenceOn(monthly, n))).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ]);
    expect(occurrenceOn({ unit: 'year', every: 1, from: '2028-02-29' }, 1)).toBe('2029-02-28');
    expect(occurrenceOn({ unit: 'day', every: 3, from: '2027-12-30' }, 1)).toBe('2028-01-02');
  });

  it('finds the last date on or before a day, and none before the first', () => {
    expect(lastOccurrenceOnOrBefore(fortnightly, '2027-01-03')).toBeNull();
    expect(lastOccurrenceOnOrBefore(fortnightly, '2027-01-04')).toBe('2027-01-04');
    expect(lastOccurrenceOnOrBefore(fortnightly, '2027-02-14')).toBe('2027-02-01');
    expect(lastOccurrenceOnOrBefore(monthly, '2027-02-27')).toBe('2027-01-31');
    expect(lastOccurrenceOnOrBefore(monthly, '2027-02-28')).toBe('2027-02-28');
    expect(lastOccurrenceOnOrBefore(monthly, '2030-03-30')).toBe('2030-02-28');
  });

  it('finds the first date on or after a day', () => {
    expect(firstOccurrenceOnOrAfter(fortnightly, '2026-01-01')).toBe('2027-01-04');
    expect(firstOccurrenceOnOrAfter(fortnightly, '2027-01-05')).toBe('2027-01-18');
    expect(firstOccurrenceOnOrAfter(fortnightly, '2027-01-18')).toBe('2027-01-18');
    expect(firstOccurrenceOnOrAfter(monthly, '2027-03-01')).toBe('2027-03-31');
  });

  it('never gives a day that already has its issue to a changed schedule', () => {
    expect(nextRepeatDate(fortnightly, '2027-01-18', null)).toBe('2027-01-18');
    expect(nextRepeatDate(fortnightly, '2027-01-18', '2027-01-18')).toBe('2027-02-01');
    expect(nextRepeatDate(fortnightly, '2027-01-19', '2027-01-04')).toBe('2027-02-01');
  });

  it('names a schedule', () => {
    expect(describeRepeat('day', 1)).toBe('Every day');
    expect(describeRepeat('week', 2)).toBe('Every 2 weeks');
  });
});

describe('issue_template.create', () => {
  const fields = {
    id: '0193b000-0000-7000-8000-000000000001',
    team_id: '0193b000-0000-7000-8000-0000000000b1',
    name: ' Release ',
    title: '',
    description: '',
    status: null,
    priority: null,
    assignee_id: null,
    label_ids: [],
    project_id: null,
    due_in_days: null,
    estimate: null,
    sub_issues: [],
    repeat: null,
  };

  it('trims the name and takes an empty title', () => {
    expect(createIssueTemplateSchema.parse(fields)).toMatchObject({ name: 'Release', title: '' });
  });

  it('wants a project for a schedule, and a team for a project', () => {
    const repeat = { unit: 'week', every: 1, from: '2027-01-04' };
    expect(createIssueTemplateSchema.safeParse({ ...fields, repeat }).success).toBe(false);
    const project_id = '0193b000-0000-7000-8000-0000000000c1';
    expect(createIssueTemplateSchema.safeParse({ ...fields, repeat, project_id }).success).toBe(true);
    expect(createIssueTemplateSchema.safeParse({ ...fields, project_id, team_id: null }).success).toBe(false);
  });

  it('takes no schedule from before 1970, such as a year typed with two digits', () => {
    const project_id = '0193b000-0000-7000-8000-0000000000c1';
    const from = (day: string) =>
      createIssueTemplateSchema.safeParse({ ...fields, project_id, repeat: { unit: 'week', every: 1, from: day } })
        .success;
    expect(from('0027-01-04')).toBe(false);
    expect(from('1970-01-01')).toBe(true);
  });
});
