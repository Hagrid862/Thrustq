// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UnsubscribeOutcome } from '../lib/notification/unsubscribe';
import { NotificationUnsubscribe } from './notification-unsubscribe';

const token = (type: string) => `v1.0198f3a0-0000-7000-8000-000000000001.all.${type}.${'A'.repeat(43)}`;

function open(hash: string, answer: UnsubscribeOutcome | Promise<UnsubscribeOutcome> = { kind: 'done' }) {
  window.history.replaceState({ kept: true }, '', `/unsubscribe${hash}`);
  const send = vi.fn(async (_token: string) => answer);
  render(<NotificationUnsubscribe send={send} />);
  return { send, user: userEvent.setup() };
}

const turnOff = () => screen.findByRole('button', { name: 'Turn off these emails' });

describe('NotificationUnsubscribe', () => {
  afterEach(cleanup);

  it('changes nothing on load: it only shows the button, with the words of the type', async () => {
    const { send } = open(`#token=${token('mentioned')}`);
    const button = await turnOff();
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).not.toBe('true'));
    expect(screen.getByRole('heading', { level: 1, name: 'Stop emails about mentions?' })).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
  });

  it('says every notification email for the link of the header', async () => {
    open(`#token=${token('all')}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Stop notification emails?' })).toBeTruthy();
  });

  it('takes the token out of the address and keeps it when React runs the effect twice', async () => {
    window.history.replaceState({ kept: true }, '', `/unsubscribe#token=${token('assigned')}`);
    const send = vi.fn(async (): Promise<UnsubscribeOutcome> => ({ kind: 'done' }));
    render(
      <StrictMode>
        <NotificationUnsubscribe send={send} />
      </StrictMode>,
    );
    const button = await turnOff();
    expect(screen.queryByRole('heading', { name: "This link doesn't work" })).toBeNull();
    expect(window.location.hash).toBe('');
    expect(window.history.state).toEqual({ kept: true });
    await userEvent.setup().click(button);
    expect(send).toHaveBeenCalledExactlyOnceWith(token('assigned'));
  });

  it('POSTs once when the button is pressed and says it is done', async () => {
    const { send, user } = open(`#token=${token('assigned')}`);
    const button = await turnOff();
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).not.toBe('true'));
    await user.click(button);
    await user.click(button);
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: "You won't get emails about issues assigned to you any more",
      }),
    ).toBeTruthy();
  });

  it('keeps the button and says why when the answer is a trouble, so Try again works', async () => {
    const { send, user } = open(`#token=${token('assigned')}`, { kind: 'offline' });
    await user.click(await turnOff());
    expect((await screen.findByRole('alert')).textContent).toBe(
      "Can't reach Thrustq. Check your connection and try again.",
    );
    expect(screen.getByRole('button', { name: 'Turn off these emails' })).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(['', '#token=abc', '#other=1'])('says the link does not work for %j and sends nothing', async (hash) => {
    const { send } = open(hash);
    expect(await screen.findByRole('heading', { name: "This link doesn't work" })).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
  });

  it('says the link does not work when the API does not know the token', async () => {
    const { user } = open(`#token=${token('assigned')}`, { kind: 'unknown-link' });
    await user.click(await turnOff());
    expect(await screen.findByRole('heading', { name: "This link doesn't work" })).toBeTruthy();
  });
});
