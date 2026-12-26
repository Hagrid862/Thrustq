'use client';

import type { NotificationType } from '@thrustq/shared';
import dynamic from 'next/dynamic';
import { useId } from 'react';
import { cx } from '../lib/cx';
import { useNotificationPreferences } from '../lib/notification/use-preferences';
import { useStoreStatus, useWorkspace, useWorkspaceRole } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { sectionHeading } from './section-heading';
import { SettingsLayout, settingsCard } from './settings-layout';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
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

  if (!identity || status !== 'ready') return <ShellPlaceholder title={TITLE} />;
  if (role === null) return sync.hasCopy ? <ShellNotFound /> : <ShellPlaceholder title={TITLE} />;
  return <Preferences userId={identity.userId} workspaceId={identity.workspaceId} />;
}

function Preferences({ userId, workspaceId }: { userId: string; workspaceId: string }) {
  const { preferences, canEdit, set } = useNotificationPreferences(userId, workspaceId);
  const workspace = useWorkspace(workspaceId);
  const noteId = useId();

  return (
    <>
      <ShellHeader title={TITLE} />
      <ShellContent>
        <SettingsLayout page="notifications">
          <div className="flex max-w-560 flex-col gap-8">
            <p className="m-0 text-reading text-text-secondary">
              Choose what reaches you{workspace ? ` in ${workspace.name}` : ''}. “In-app” puts it in your Inbox. “Email”
              sends a digest of what is still unread after 15 minutes, at most one email every 15 minutes. With both
              off, you are not told.
            </p>
            <p className="m-0 text-small text-text-tertiary">
              These are your own choices for this workspace. Another workspace has its own.
            </p>
          </div>
          <div className={cx(settingsCard, 'flex flex-col')}>
            <div className="flex items-center gap-24 max-md:pb-4">
              <h2 className={cx(sectionHeading, 'min-w-0 flex-1')}>What reaches you</h2>
              {/* The two columns are named once; a phone names each switch instead. */}
              <span aria-hidden className="w-48 text-center text-small-medium text-text-tertiary max-md:hidden">
                In-app
              </span>
              <span aria-hidden className="w-48 text-center text-small-medium text-text-tertiary max-md:hidden">
                Email
              </span>
            </div>
            <ul aria-label="Notification types" className="m-0 flex list-none flex-col p-0">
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
          </div>
          {!canEdit && (
            <p id={noteId} className="text-small text-text-tertiary">
              Sync stopped. Your choices can’t be saved until it runs again.
            </p>
          )}
          <PushSettings userId={userId} />
        </SettingsLayout>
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
        className="m-0 -mx-8 flex min-w-0 flex-wrap items-center justify-between gap-x-24 gap-y-12 rounded-8 border-0 px-8 py-12 hover:bg-surface-hover"
      >
        <div className="flex min-w-0 flex-1 basis-[240px] flex-col gap-2">
          <h3 id={nameId} className="m-0 text-body-medium text-text-primary">
            {name}
          </h3>
          <p id={descriptionId} className="m-0 text-small text-text-tertiary">
            {description}
          </p>
        </div>
        <div className="flex items-center gap-24">
          <Toggle
            label={<span className="md:sr-only">In-app</span>}
            className="md:w-48 md:items-center"
            checked={inApp}
            aria-disabled={inert || undefined}
            aria-describedby={describedBy}
            onChange={(event) => {
              if (!inert) onChange('in_app', event.currentTarget.checked);
            }}
          />
          <Toggle
            label={<span className="md:sr-only">Email</span>}
            className="md:w-48 md:items-center"
            checked={email}
            aria-disabled={inert || undefined}
            aria-describedby={describedBy}
            onChange={(event) => {
              if (!inert) onChange('email', event.currentTarget.checked);
            }}
          />
        </div>
      </fieldset>
    </li>
  );
}
