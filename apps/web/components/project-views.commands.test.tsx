// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectLayout } from '../lib/project/layout-preference';
import { setViewportWidth } from '../lib/testing/viewport';
import { CommandMenuProvider } from './command-menu-provider';
import { optionTexts } from './issue-picker-testing';
import { ProjectViews } from './project-header';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/acme' }));

function setup(layout: ProjectLayout) {
  const onLayoutChange = vi.fn();
  const user = userEvent.setup();
  render(
    <CommandMenuProvider>
      <ProjectViews layout={layout} onLayoutChange={onLayoutChange} />
    </CommandMenuProvider>,
  );
  return { user, onLayoutChange };
}

const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
};

beforeEach(() => setViewportWidth(1440));
afterEach(cleanup);

describe('the layout switch in the command menu (F9 step 4)', () => {
  it('offers the board from the list, and switches to it', async () => {
    const { user, onLayoutChange } = setup('list');
    await open(user);
    expect(optionTexts(screen.getByRole('listbox'))).toEqual(['Switch to board']);
    await user.keyboard('{Enter}');
    expect(onLayoutChange).toHaveBeenCalledWith('board');
    expect(screen.queryByRole('dialog', { name: 'Command menu' })).toBeNull();
  });

  it('offers the list from the board, and switches to it', async () => {
    const { user, onLayoutChange } = setup('board');
    await open(user);
    await user.keyboard('switch{Enter}');
    expect(onLayoutChange).toHaveBeenCalledWith('list');
  });

  it('offers it in a narrow window with a mouse, which keeps the switch (a laptop at 400% zoom)', async () => {
    setViewportWidth(390, 'fine');
    const { user, onLayoutChange } = setup('list');
    await open(user);
    await user.keyboard('{Enter}');
    expect(onLayoutChange).toHaveBeenCalledWith('board');
  });

  it('offers nothing on a phone (a touch screen below md), which has no board', async () => {
    setViewportWidth(390, 'coarse');
    const { user, onLayoutChange } = setup('list');
    await open(user);
    expect(screen.queryByRole('option')).toBeNull();
    expect(onLayoutChange).not.toHaveBeenCalled();
  });
});
