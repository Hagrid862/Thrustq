'use client';

import { PictureField as LurtPictureField } from '@lurtia/lurt';
import { PICTURE_TYPES, picturePath } from '@thrustq/shared';
import { useId, useRef, useState } from 'react';
import { initials } from '../lib/avatar';
import { type PictureTarget, removePicture, uploadPicture } from '../lib/picture/upload';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { SettingsMessage } from './settings-section';

type Props = {
  /** The visible label ("Picture", "Logo"). */
  label: string;
  hint: string;
  /** The name of the person or workspace: the initials shown while there is no picture. */
  name: string;
  target: PictureTarget;
  /** The picture in the local copy. */
  pictureId: string | null | undefined;
  /** For tests. */
  upload?: typeof uploadPicture;
  remove?: typeof removePicture;
};

/**
 * A person's picture or a workspace's logo (#700): Lurt's `PictureField`, which shows what there is now and takes a new
 * one with a button, a drop or a paste. It is sent at once. Sending and removing need a connection, so offline the field
 * is off with the reason under it. What goes wrong is said there too, out loud. The new picture shows with the pull that follows.
 */
export function PictureField({
  label,
  hint,
  name,
  target,
  pictureId,
  upload = uploadPicture,
  remove = removePicture,
}: Props) {
  const needsConnection = useNeedsConnectionText();
  const engine = useSyncEngine();
  const { canEdit, online: connected } = useConnectionGuard();
  const offline = canEdit && !connected;
  const labelId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  /** The file on its way, or sent, and the picture it takes the place of: shown until the copy holds another. */
  const [picked, setPicked] = useState<{ file: File; over: string | null }>();
  // The state updates after the render; the ref stops a second send in the same tick.
  const sending = useRef(false);

  async function send(action: () => ReturnType<typeof upload>, done: string) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    const outcome = await action();
    sending.current = false;
    setBusy(false);
    if (outcome.kind === 'failed') {
      setPicked(undefined);
      setError(outcome.message);
      return;
    }
    toast(done);
    void engine?.pull();
  }

  // Forgotten once it has been replaced, or it would come back when the picture is taken away somewhere else.
  if (picked && picked.over !== (pictureId ?? null)) setPicked(undefined);
  const shown = picked ? picked.file : pictureId ? picturePath(pictureId) : null;

  return (
    <section aria-labelledby={labelId} className="flex max-w-120 flex-col gap-3">
      <h3 id={labelId} className="m-0 text-small-medium text-text-secondary">
        {label}
      </h3>
      <LurtPictureField
        aria-labelledby={labelId}
        aria-busy={busy || undefined}
        value={shown}
        onValueChange={(file) => {
          if (sending.current) return;
          if (!file) {
            setPicked(undefined);
            void send(() => remove(target), 'Picture removed');
            return;
          }
          setPicked({ file, over: pictureId ?? null });
          void send(() => upload(target, file), 'Picture saved');
        }}
        size="md"
        initials={initials(name)}
        accept={PICTURE_TYPES.join(',')}
        uploadLabel="Upload picture"
        changeLabel="Change picture"
        disabled={!connected}
        helper={hint}
      />
      <SettingsMessage>{offline && needsConnection}</SettingsMessage>
      <SettingsMessage role="alert" tone="danger">
        {error}
      </SettingsMessage>
    </section>
  );
}
