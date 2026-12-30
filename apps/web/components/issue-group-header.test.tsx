// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { groupLabel, IssueGroupHeader } from './issue-group-header';

describe('IssueGroupHeader', () => {
  afterEach(cleanup);

  it('names the toggle with its visible text first: "In Progress 0 issues" (Label in Name)', () => {
    render(<IssueGroupHeader name="In Progress" icon={null} count={0} expanded onToggle={() => {}} />);
    const toggle = screen.getByRole('button', { name: 'In Progress 0 issues' });
    // The visible text (axe reads the text content) is the start of the name, words separated as on screen.
    expect(toggle.textContent).toBe('In Progress 0');
    expect(toggle.getAttribute('aria-label')?.startsWith(toggle.textContent ?? '')).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('says "issue" for one', () => {
    expect(groupLabel('Done', 1)).toBe('Done 1 issue');
    expect(groupLabel('Todo', 8)).toBe('Todo 8 issues');
  });
});
