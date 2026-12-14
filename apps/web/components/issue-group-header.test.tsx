// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { groupLabel, IssueGroupHeader } from './issue-group-header';

describe('IssueGroupHeader', () => {
  afterEach(cleanup);

  it('names the toggle with its visible text first: "In Progress 0 issues" (Label in Name)', () => {
    render(<IssueGroupHeader status="in_progress" count={0} expanded onToggle={() => {}} />);
    const toggle = screen.getByRole('button', { name: 'In Progress 0 issues' });
    // The visible words (the status, then the count) are the start of the name, in the order shown on screen.
    const [status, count] = Array.from(toggle.querySelectorAll('span'), (span) => span.textContent);
    expect(toggle.getAttribute('aria-label')?.startsWith(`${status} ${count}`)).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('says "issue" for one', () => {
    expect(groupLabel('done', 1)).toBe('Done 1 issue');
    expect(groupLabel('todo', 8)).toBe('Todo 8 issues');
  });
});
