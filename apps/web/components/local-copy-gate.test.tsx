// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLocalCopyProblem } from '../lib/sync/provider';
import { LocalCopyGate } from './local-copy-gate';

vi.mock('../lib/sync/provider', () => ({ useLocalCopyProblem: vi.fn() }));

const retry = vi.fn();
const show = (problem: ReturnType<typeof useLocalCopyProblem>['problem']) => {
  vi.mocked(useLocalCopyProblem).mockReturnValue({ problem, retry });
  render(
    <LocalCopyGate>
      <p>pages</p>
    </LocalCopyGate>,
  );
};

describe('LocalCopyGate', () => {
  afterEach(cleanup);

  it('shows the pages while there is nothing wrong with the copy', () => {
    show(null);
    expect(screen.getByText('pages')).toBeDefined();
  });

  it('says the copy cannot be opened, and tries again', async () => {
    show('unavailable');
    expect(screen.queryByText('pages')).toBeNull();
    expect(screen.getByRole('heading', { name: "Can't open your local copy" })).toBeDefined();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it.each([
    ['deleted', 'Local copy removed'],
    ['updated', 'Thrustq was updated'],
  ] as const)('asks for a reload when the copy is %s', (problem, title) => {
    show(problem);
    expect(screen.queryByText('pages')).toBeNull();
    expect(screen.getByRole('heading', { name: title })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDefined();
  });
});
