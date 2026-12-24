// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { issueStatusSchema } from '@thrustq/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { StatusIcon } from './status-icon';

const expected = {
  triage: ['Triage', 'text-label-orange'],
  backlog: ['Backlog', 'text-status-backlog'],
  todo: ['Todo', 'text-status-todo'],
  in_progress: ['In Progress', 'text-status-in-progress'],
  in_review: ['In Review', 'text-status-in-review'],
  done: ['Done', 'text-status-done'],
  canceled: ['Canceled', 'text-status-canceled'],
  duplicate: ['Duplicate', 'text-status-canceled'],
} as const;

describe('StatusIcon', () => {
  afterEach(cleanup);

  it.each(issueStatusSchema.options)('%s is a 14 px image named after the status, in its color', (status) => {
    const [name, color] = expected[status];
    render(<StatusIcon status={status} />);
    const icon = screen.getByRole('img', { name });
    expect(icon.getAttribute('width')).toBe('14');
    expect(icon.getAttribute('height')).toBe('14');
    expect(icon.classList.contains(color)).toBe(true);
  });

  it('draws a different shape for every status', () => {
    const { container } = render(
      issueStatusSchema.options.map((status) => <StatusIcon key={status} status={status} />),
    );
    const shapes = Array.from(container.querySelectorAll('svg'), (svg) => svg.innerHTML);
    expect(new Set(shapes).size).toBe(issueStatusSchema.options.length);
  });

  it('passes layout classes and native attributes through', () => {
    render(<StatusIcon status="todo" className="mr-4" data-testid="icon" />);
    expect(screen.getByTestId('icon').classList.contains('mr-4')).toBe(true);
  });
});
