'use client';

import {
  IconAlarm,
  IconArchive,
  IconArchiveOff,
  IconChecks,
  IconDots,
  IconTrash,
  IconTrashX,
} from '@tabler/icons-react';
import { useMemo, useState } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { useRow } from '../lib/store';
import { Appear } from './appear';
import { useRegisterCommands } from './command-menu-provider';
import { ConfirmDialog } from './confirm-dialog';
import { IconButton } from './icon-button';
import { DropdownMenu } from './menu';

type Props = {
  /** Whether the person can change their Inbox and it lists anything. */
  visible: boolean;
  /** Whether a read one is listed. */
  anyRead: boolean;
  /** Whether any is not snoozed: "Delete all" leaves the snoozed ones. */
  anyAwake: boolean;
  /** The keyboard's notification, or `null`. */
  selectedId: string | null;
  snooze: (notificationId: string) => void;
  remove: (notificationId: string) => void;
  removeAll: (readOnly: boolean) => void;
  toggleArchived: (notificationId: string) => void;
  archiveAll: (readOnly: boolean) => void;
  /** Only while something is unread. */
  markAllRead?: () => void;
};

/**
 * What the Inbox adds beyond reading (#704): the header's "⋯" with "Archive all read", "Delete all read" and "Delete
 * all…" (which asks first), and the same with "Snooze", "Archive" and "Delete" of the selected row in `⌘K`.
 */
export function InboxActionsMenu(props: Props) {
  const { visible, anyRead, anyAwake, selectedId, snooze, remove, removeAll, markAllRead } = props;
  const { toggleArchived, archiveAll } = props;
  const selectedArchived = useRow('notification', selectedId)?.archived_at != null;
  const [asking, setAsking] = useState(false);

  const source = useMemo<CommandSource | null>(() => {
    if (!visible) return null;
    // They change data on `Enter`, so only the start of a title finds one, from the second word on.
    const careful = { group: 'actions' as const, titleStartOnly: true, minQueryWords: 2 };
    return {
      id: 'inbox-actions',
      commands: [
        ...(selectedId === null
          ? []
          : [
              {
                id: 'inbox-snooze',
                title: 'Snooze notification…',
                group: 'actions' as const,
                icon: IconAlarm,
                shortcut: 'inbox.snooze' as const,
                run: (menu: { close: () => void; afterClose: (then: () => void) => void }) => {
                  menu.close();
                  menu.afterClose(() => snooze(selectedId));
                },
              },
              {
                ...careful,
                id: 'inbox-archive',
                title: selectedArchived ? 'Move notification to Inbox' : 'Archive notification',
                icon: selectedArchived ? IconArchiveOff : IconArchive,
                shortcut: 'inbox.archive' as const,
                run: (menu: { close: () => void }) => {
                  menu.close();
                  toggleArchived(selectedId);
                },
              },
              {
                ...careful,
                id: 'inbox-delete',
                title: 'Delete notification',
                icon: IconTrash,
                shortcut: 'inbox.delete' as const,
                run: (menu: { close: () => void }) => {
                  menu.close();
                  remove(selectedId);
                },
              },
            ]),
        ...(anyRead
          ? [
              {
                ...careful,
                id: 'inbox-archive-read',
                title: 'Archive all read notifications',
                icon: IconArchive,
                run: (menu: { close: () => void }) => {
                  menu.close();
                  archiveAll(true);
                },
              },
              {
                ...careful,
                id: 'inbox-delete-read',
                title: 'Delete all read notifications',
                icon: IconTrashX,
                run: (menu: { close: () => void }) => {
                  menu.close();
                  removeAll(true);
                },
              },
            ]
          : []),
        ...(anyAwake
          ? [
              {
                ...careful,
                id: 'inbox-delete-all',
                title: 'Delete all notifications…',
                icon: IconTrash,
                run: (menu: { close: () => void; afterClose: (then: () => void) => void }) => {
                  menu.close();
                  menu.afterClose(() => setAsking(true));
                },
              },
            ]
          : []),
      ],
    };
  }, [visible, anyRead, anyAwake, selectedId, selectedArchived, snooze, remove, removeAll, toggleArchived, archiveAll]);
  useRegisterCommands(source);

  return (
    <>
      <Appear>
        {visible && (
          <span className="motion-item [--collapse-gap:--spacing(3)]">
            <span className="flex">
              <DropdownMenu
                trigger={<IconButton icon={IconDots} label="Inbox actions" size="small" className="max-md:size-11" />}
                align="end"
                items={[
                  // The header's button is not there on the narrowest phones.
                  ...(markAllRead
                    ? [{ id: 'mark-all-read', label: 'Mark all as read', icon: IconChecks, onSelect: markAllRead }]
                    : []),
                  {
                    id: 'archive-read',
                    label: 'Archive all read',
                    icon: IconArchive,
                    disabled: !anyRead,
                    onSelect: () => archiveAll(true),
                  },
                  {
                    id: 'delete-read',
                    label: 'Delete all read',
                    icon: IconTrash,
                    disabled: !anyRead,
                    onSelect: () => removeAll(true),
                  },
                  {
                    id: 'delete-all',
                    label: 'Delete all…',
                    icon: IconTrash,
                    tone: 'danger',
                    disabled: !anyAwake,
                    onSelect: () => setAsking(true),
                  },
                ]}
              />
            </span>
          </span>
        )}
      </Appear>
      <ConfirmDialog
        title="Delete all notifications?"
        confirmLabel="Delete all"
        tone="danger"
        open={asking}
        onOpenChange={setAsking}
        onConfirm={() => removeAll(false)}
      >
        Every notification in your Inbox is deleted, read and unread. Snoozed and archived ones stay.
      </ConfirmDialog>
    </>
  );
}
