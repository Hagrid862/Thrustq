// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AvatarPicturesContext } from '../lib/picture/pictures-context';
import { Avatar } from './avatar';
import { PictureField } from './picture-field';

const pull = vi.fn(() => Promise.resolve());
const connection = { canEdit: true, online: true };
vi.mock('../lib/sync/provider', () => ({
  useConnectionGuard: () => connection,
  useSyncEngine: () => ({ pull }),
}));
vi.mock('../lib/sync/use-needs-connection-text', () => ({ useNeedsConnectionText: () => 'Needs a connection' }));
const toast = vi.hoisted(() => vi.fn());
vi.mock('../lib/toast', () => ({ toast }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  connection.online = true;
});

const file = new File(['x'], 'me.png', { type: 'image/png' });
const AVATAR = '0193f500-0000-7000-8000-000000000001';
const PICTURE = '0193f500-0000-7000-8000-000000000002';

function setup(pictureId: string | null = null) {
  const upload = vi.fn().mockResolvedValue({ kind: 'done' });
  const remove = vi.fn().mockResolvedValue({ kind: 'done' });
  const { container } = render(
    <PictureField
      label="Picture"
      hint="Shown beside your name."
      name="Ana"
      target={{ kind: 'avatar' }}
      pictureId={pictureId}
      upload={upload}
      remove={remove}
    />,
  );
  return {
    upload,
    remove,
    user: userEvent.setup(),
    input: container.querySelector('input[type="file"]') as HTMLInputElement,
  };
}

describe('PictureField (#700)', () => {
  it('sends the chosen file, says it is saved and asks for the change', async () => {
    const { upload, user, input } = setup();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    await user.upload(input, file);
    expect(upload).toHaveBeenCalledWith({ kind: 'avatar' }, file);
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Picture saved'));
    expect(pull).toHaveBeenCalled();
  });

  it('does not bring back a sent file once its picture is gone', async () => {
    const field = (pictureId: string | null) => (
      <PictureField
        label="Picture"
        hint=""
        name="Ana"
        target={{ kind: 'avatar' }}
        pictureId={pictureId}
        upload={upload}
      />
    );
    const upload = vi.fn().mockResolvedValue({ kind: 'done' });
    const { container, rerender } = render(field(null));
    await userEvent.upload(container.querySelector('input[type="file"]') as HTMLInputElement, file);
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Change picture' })).toBeTruthy();
    rerender(field(PICTURE));
    // Taken away on another device.
    rerender(field(null));
    expect(screen.getByRole('button', { name: 'Upload picture' })).toBeTruthy();
  });

  it('removes the picture there is', async () => {
    const { remove, user } = setup(PICTURE);
    expect(screen.getByRole('button', { name: 'Change picture' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(remove).toHaveBeenCalledWith({ kind: 'avatar' });
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Picture removed'));
  });

  it('says why an upload failed and keeps the buttons usable', async () => {
    const { upload, user, input } = setup();
    upload.mockResolvedValue({ kind: 'failed', message: 'That file isn’t a picture we can use.' });
    await user.upload(input, file);
    expect((await screen.findByRole('alert')).textContent).toBe('That file isn’t a picture we can use.');
    expect(toast).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Upload picture' }).getAttribute('aria-disabled')).toBeNull();
  });

  it('is off offline and says a connection is needed', async () => {
    connection.online = false;
    const { remove, user } = setup(PICTURE);
    expect(screen.getAllByText('Needs a connection').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(remove).not.toHaveBeenCalled();
  });
});

describe('Avatar with the pictures of the local copy (#700)', () => {
  const picture = (container: HTMLElement) => container.querySelector<HTMLElement>('[style]')?.style.backgroundImage;

  it('draws the person’s own picture by user id, and initials for someone without one', () => {
    const { container } = render(
      <AvatarPicturesContext.Provider value={{ [AVATAR]: PICTURE }}>
        <Avatar name="Ana" userId={AVATAR} />
      </AvatarPicturesContext.Provider>,
    );
    expect(picture(container)).toBe(`url("/api/pictures/${PICTURE}")`);
    cleanup();
    expect(picture(render(<Avatar name="Ana" userId={AVATAR} />).container)).toBeUndefined();
  });
});
