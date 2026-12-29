'use client';

import { useEffect, useId, useState } from 'react';
import { disablePush, enablePush, type PushState, pushState } from '../lib/push/push';
import { safeReportError } from '../lib/report-error';
import { toast } from '../lib/toast';
import { Fold } from './appear';
import { SettingsSection } from './settings-section';
import { Toggle } from './toggle';

/**
 * The switch for web push in the browser in use (#704), under the types of the "Notifications" page. It shows nothing
 * until the server says it has web push, so a server without keys has no trace of it.
 */
export function PushSettings({ userId }: { userId: string }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const headingId = useId();

  useEffect(() => {
    let active = true;
    pushState(userId).then(
      (next) => {
        if (active) setState(next);
      },
      // Offline, say: the section stays away until the page is opened again.
      () => {},
    );
    return () => {
      active = false;
    };
  }, [userId]);

  const shown = state && state.status !== 'hidden' ? state : null;

  const change = async (on: boolean) => {
    const key = shown?.key;
    if (busy || !key) return;
    setBusy(true);
    try {
      if (on) setState({ status: await enablePush(userId, key), key });
      else {
        await disablePush();
        setState({ status: 'off', key });
      }
    } catch (error) {
      safeReportError(error);
      toast(`Couldn’t turn ${on ? 'on' : 'off'} push notifications. Try again.`);
    } finally {
      setBusy(false);
    }
  };

  // The answer of the server comes after the page: the tile opens instead of jumping in. The fold takes the column's gap.
  return (
    <Fold outer="-mt-2" className="pt-2">
      {shown ? (
        <SettingsSection title="This browser" headingId={headingId}>
          {shown.status === 'unsupported' && (
            <p className="m-0 text-small text-text-tertiary">
              This browser can’t show push notifications as it runs now. On an iPhone or iPad, add Thrustq to the Home
              Screen and open it from there.
            </p>
          )}
          {shown.status === 'blocked' && (
            <p className="m-0 text-small text-text-tertiary">
              Notifications are blocked for this site. Allow them in your browser’s settings, then open this page again.
            </p>
          )}
          {(shown.status === 'on' || shown.status === 'off') && (
            <Toggle
              label="Push notifications"
              description="What reaches your Inbox is also shown by this device, even when Thrustq is closed."
              checked={shown.status === 'on'}
              aria-disabled={busy || undefined}
              onChange={(event) => void change(event.currentTarget.checked)}
            />
          )}
        </SettingsSection>
      ) : null}
    </Fold>
  );
}
