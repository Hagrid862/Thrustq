// @vitest-environment jsdom
import { IconDots } from '@tabler/icons-react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DropdownMenu } from './menu';
import { OnFirstPress } from './on-first-press';
import { Popover } from './popover';

const button = () => screen.getByRole('button', { name: 'Actions' });

function menu(onSelect = () => {}) {
  render(
    <OnFirstPress icon={IconDots} label="Actions" popup="menu">
      {(trigger) => (
        <DropdownMenu label="Actions" items={[{ id: 'one', label: 'Copy link', onSelect }]} trigger={trigger} />
      )}
    </OnFirstPress>,
  );
  return userEvent.setup();
}

describe('OnFirstPress', () => {
  afterEach(cleanup);

  it('is only the button, with the browser’s tooltip, until it is pressed', () => {
    menu();
    expect(button().getAttribute('title')).toBe('Actions');
    expect(button().getAttribute('aria-haspopup')).toBe('menu');
    expect(button().getAttribute('aria-expanded')).toBe('false');
  });

  it('opens on the first press, and on the ones after it', async () => {
    const onSelect = vi.fn();
    const user = menu(onSelect);
    for (const times of [1, 2]) {
      await user.click(button());
      await user.click(await screen.findByRole('menuitem', { name: 'Copy link' }));
      expect(onSelect).toHaveBeenCalledTimes(times);
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    }
  });

  it('opens from the keyboard and gives focus back to the button', async () => {
    const user = menu();
    button().focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu');
    await waitFor(() => expect(screen.getByRole('menu').contains(document.activeElement)).toBe(true));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(button()));
  });

  it('does the same for a popover', async () => {
    render(
      <OnFirstPress icon={IconDots} label="Actions" popup="dialog">
        {(trigger) => (
          <Popover label="Pick one" trigger={trigger}>
            <button type="button">One</button>
          </Popover>
        )}
      </OnFirstPress>,
    );
    const user = userEvent.setup();
    button().focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'One' })));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(button()));
  });
});
