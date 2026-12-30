'use client';

import type { NotificationType } from '@thrustq/shared';
import dynamic from 'next/dynamic';
import { useId } from 'react';
import { cx } from '../lib/cx';
import { useNotificationPreferences } from '../lib/notification/use-preferences';
import { useStoreStatus, useWorkspace, useWorkspaceRole } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { SettingsPageColumn, SettingsPlaceholder } from './settings-page';
import { SettingsMessage, SettingsSection, settingsRow } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { Toggle } from './toggle';

const TITLE = 'Notifications';

/** Loaded with the page that shows it, not with the app. */
const PushSettings = dynamic(() => import('./push-settings').then((module) => module.PushSettings), { ssr: false });

/** What each type says, in the words of P7. The order is the order of the page. */
const TYPE_TEXT: Record<NotificationType, { name: string; description: string }> = {
  assigned: { name: 'Assigned to you', description: 'An issue is assigned to you.' },
  mentioned: { name: 'Mentions', description: 'Someone mentions you in a comment, a description or a document.' },
  commented: { name: 'New comments', description: 'A new comment on an issue or a document you are subscribed to.' },
  status_changed: { name: 'Status changes', description: 'The status of an issue you are subscribed to changes.' },
  reacted: {
    name: 'Reactions',
    description: 'Someone reacts to your comment, or to the description of an issue you created.',
  },
  reminder: {
    name: 'Reminders',
    description: 'A reminder you set on an issue is due, or an issue you snoozed is back in triage.',
  },
  due_soon: {
    name: 'Due dates',
    description: 'An issue you are subscribed to is due soon or overdue, or its SLA is at risk or breached.',
  },
  initiative_updated: {
    name: 'Initiative updates',
    description: 'Someone posts a status update on an initiative you follow.',
  },
  pull_request: {
    name: 'Pull requests',
    description:
      'A pull request of an issue you are subscribed to is merged, closed, approved, asked for changes or fails its checks.',
  },
};

/**
 * The "Notifications" page (P7, P11, #442, no Figma frame: built from `docs/design` with the settings pages): for each
 * type, an in-app and an email switch, the person's own, for this workspace (the switches are stored per workspace).
 * Every member has it, so it only waits for the local copy to know who they are; someone with no current membership in a
 * copy that has had its first pull gets Not found, like any page they may not open.
 *
 * A switch applies at once (`notification_preference.set`, offline too: the change queues like any other) and shows
 * the stored value, so after a refusal the engine rolls it back. The in-app switch also decides what the Inbox shows
 * (the Inbox filters by it when it is read), and a type with both switches off makes no notification at all (#434).
 */
export function NotificationPreferencesPage() {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);

  if (!identity || status !== 'ready') return <SettingsPlaceholder title={TITLE} />;
  if (role === null) return sync.hasCopy ? <ShellNotFound /> : <SettingsPlaceholder title={TITLE} />;
  return <Preferences userId={identity.userId} workspaceId={identity.workspaceId} />;
}

function Preferences({ userId, workspaceId }: { userId: string; workspaceId: string }) {
  const { preferences, canEdit, set } = useNotificationPreferences(userId, workspaceId);
  const workspace = useWorkspace(workspaceId);
  const noteId = useId();
  const headingId = useId();

  return (
    <>
      <ShellHeader title={TITLE} />
      <ShellContent>
        <SettingsPageColumn>
          <SettingsSection
            title="What reaches you"
            headingId={headingId}
            description={`Choose what reaches you${workspace ? ` in ${workspace.name}` : ''}. “In-app” puts it in your Inbox. “Email” sends a digest of what is still unread after 15 minutes, at most one email every 15 minutes. With both off, you are not told.`}
          >
            <p className="m-0 -mt-2 text-small text-text-tertiary">
              These are your own choices for this workspace. Another workspace has its own.
            </p>
            <ul
              aria-label="Notification types"
              className="-mx-2 my-0 flex list-none flex-col p-0 @min-[68rem]:grid @min-[68rem]:grid-cols-2 @min-[68rem]:gap-x-6"
            >
              {preferences.map(({ type, in_app, email }) => (
                <TypeRow
                  key={type}
                  type={type}
                  inApp={in_app}
                  email={email}
                  inert={!canEdit}
                  noteId={noteId}
                  onChange={(switchName, on) => set(type, switchName, on)}
                />
              ))}
            </ul>
            <SettingsMessage id={noteId}>
              {!canEdit && 'Sync stopped. Your choices can’t be saved until it runs again.'}
            </SettingsMessage>
          </SettingsSection>
          <PushSettings userId={userId} />
        </SettingsPageColumn>
      </ShellContent>
    </>
  );
}

type RowProps = {
  type: NotificationType;
  inApp: boolean;
  email: boolean;
  /** Sync stopped: the switches stay focusable (`aria-disabled`) but change nothing. */
  inert: boolean;
  noteId: string;
  onChange: (switchName: 'in_app' | 'email', on: boolean) => void;
};

/**
 * One type: its name and what it means, and its two switches. The row is a `fieldset` (a group) named by the type, so the two
 * "In-app" and "Email" switches of eight are told apart by a screen reader.
 */
function TypeRow({ type, inApp, email, inert, noteId, onChange }: RowProps) {
  const nameId = useId();
  const descriptionId = useId();
  const { name, description } = TYPE_TEXT[type];
  const describedBy = inert ? noteId : undefined;
  return (
    <li>
      <fieldset
        aria-labelledby={nameId}
        aria-describedby={descriptionId}
        data-notification-type={type}
        className={cx(settingsRow, 'm-0 min-w-0 flex-wrap justify-between gap-x-6 gap-y-2 border-0 py-2')}
      >
        <div className="flex min-w-0 flex-1 basis-60 flex-col">
          <h3 id={nameId} className="m-0 text-body-medium text-text-primary">
            {name}
          </h3>
          <p id={descriptionId} className="m-0 text-small text-text-tertiary">
            {description}
          </p>
        </div>
        <div className="flex items-center gap-6">
          <Toggle
            label="In-app"
            checked={inApp}
            aria-disabled={inert || undefined}
            aria-describedby={describedBy}
            onCheckedChange={(next) => {
              if (!inert) onChange('in_app', next);
            }}
          />
          <Toggle
            label="Email"
            checked={email}
            aria-disabled={inert || undefined}
            aria-describedby={describedBy}
            onCheckedChange={(next) => {
              if (!inert) onChange('email', next);
            }}
          />
        </div>
      </fieldset>
    </li>
  );
}
