'use client';

import { useEffect, useId, useState } from 'react';
import { disablePush, enablePush, type PushState, pushState } from '../lib/push/push';
import { safeReportError } from '../lib/report-error';
import { toast } from '../lib/toast';
import { sectionHeading } from './section-heading';
import { settingsSection } from './settings-layout';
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

  if (!state || state.status === 'hidden') return null;
  const { status, key } = state;

  const change = async (on: boolean) => {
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

  return (
    <section aria-labelledby={headingId} className={settingsSection}>
      <h2 id={headingId} className={sectionHeading}>
        This browser
      </h2>
      {status === 'unsupported' && (
        <p className="m-0 text-small text-text-tertiary">
          This browser can’t show push notifications as it runs now. On an iPhone or iPad, add Thrustq to the Home
          Screen and open it from there.
        </p>
      )}
      {status === 'blocked' && (
        <p className="m-0 text-small text-text-tertiary">
          Notifications are blocked for this site. Allow them in your browser’s settings, then open this page again.
        </p>
      )}
      {(status === 'on' || status === 'off') && (
        <Toggle
          label="Push notifications"
          description="What reaches your Inbox is also shown by this device, even when Thrustq is closed."
          checked={status === 'on'}
          aria-disabled={busy || undefined}
          onChange={(event) => void change(event.currentTarget.checked)}
        />
      )}
    </section>
  );
}
