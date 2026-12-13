import { describe, expect, it } from 'vitest';
import { assigneeChangeText, labelsChangeText, priorityChangeText, statusChangeText } from './change-announcement';

describe('change announcements', () => {
  it('says the new status and priority with the names the UI writes', () => {
    expect(statusChangeText('done')).toBe('Status set to Done');
    expect(statusChangeText('in_progress')).toBe('Status set to In Progress');
    expect(priorityChangeText('high')).toBe('Priority set to High');
    expect(priorityChangeText('none')).toBe('Priority set to No priority');
  });

  it('says who the issue is assigned to, or that it is unassigned', () => {
    expect(assigneeChangeText('Ana')).toBe('Assigned to Ana');
    expect(assigneeChangeText(null)).toBe('Unassigned');
  });

  it('says every label the issue has now, or none', () => {
    expect(labelsChangeText(['Bug', 'UI'])).toBe('Labels: Bug, UI');
    expect(labelsChangeText([])).toBe('Labels: none');
  });
});
