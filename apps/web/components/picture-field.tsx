'use client';

import { PICTURE_TYPES, picturePath } from '@thrustq/shared';
import { useId, useRef, useState } from 'react';
import { type PictureTarget, removePicture, uploadPicture } from '../lib/picture/upload';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { Appear } from './appear';
import { Avatar } from './avatar';
import { Button } from './button';
import { SettingsMessage } from './settings-section';

type Props = {
  /** The visible label ("Picture", "Logo"). */
  label: string;
  hint: string;
  /** The name of the person or workspace: the preview's accessible name and its initials. */
  name: string;
  /** Picks the color of the initials, as everywhere else. */
  colorKey: string;
  target: PictureTarget;
  /** The picture in the local copy. */
  pictureId: string | null | undefined;
  /** For tests. */
  upload?: typeof uploadPicture;
  remove?: typeof removePicture;
};

/**
 * A person's picture or a workspace's logo (#700): what there is now, "Upload picture" and "Remove". Both need a
 * connection, so offline the buttons stay focusable, `aria-disabled`, with the reason beside them. What goes wrong is
 * said under them. The new picture shows with the pull that follows.
 */
export function PictureField({
  label,
  hint,
  name,
  colorKey,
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
  const noteId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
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
      setError(outcome.message);
      return;
    }
    toast(done);
    void engine?.pull();
  }

  const inert = busy || !connected;

  return (
    <section aria-labelledby={labelId} className="flex max-w-120 flex-col gap-3">
      <h3 id={labelId} className="m-0 text-small-medium text-text-secondary">
        {label}
      </h3>
      <div className="flex items-center gap-3">
        <Avatar
          name={name}
          userId={colorKey}
          src={pictureId ? picturePath(pictureId) : undefined}
          size={64}
          aria-hidden
        />
        <div className="flex flex-wrap items-center">
          <Button
            variant="secondary"
            aria-disabled={inert ? true : undefined}
            aria-busy={busy || undefined}
            aria-describedby={offline ? noteId : undefined}
            onClick={() => {
              if (!inert) input.current?.click();
            }}
          >
            {pictureId ? 'Change picture' : 'Upload picture'}
          </Button>
          {/* Comes and goes with the picture, opening its own width. */}
          <Appear>
            {Boolean(pictureId) && (
              <span className="motion-item">
                <span className="pl-2">
                  <Button
                    variant="secondary"
                    aria-disabled={inert ? true : undefined}
                    aria-describedby={offline ? noteId : undefined}
                    onClick={() => {
                      if (!inert) void send(() => remove(target), 'Picture removed');
                    }}
                  >
                    Remove
                  </Button>
                </span>
              </span>
            )}
          </Appear>
        </div>
        <input
          ref={input}
          type="file"
          accept={PICTURE_TYPES.join(',')}
          aria-label={`${label} file`}
          tabIndex={-1}
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // The same file can be chosen again after a failure.
            event.target.value = '';
            if (file) void send(() => upload(target, file), 'Picture saved');
          }}
        />
      </div>
      <p className="m-0 text-small text-text-tertiary">{hint}</p>
      <SettingsMessage id={noteId}>{offline && needsConnection}</SettingsMessage>
      <SettingsMessage role="alert" tone="danger">
        {error}
      </SettingsMessage>
    </section>
  );
}
