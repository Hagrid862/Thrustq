'use client';

import {
  IconAlarm,
  IconArchive,
  IconArchiveOff,
  IconArrowUpRight,
  IconMail,
  IconMailOpened,
  IconTrash,
} from '@tabler/icons-react';
import { cloneElement, type ReactElement, type SyntheticEvent, useRef, useState } from 'react';
import { useRow } from '../lib/store';
import { ContextMenu, ContextMenuPopup } from './menu';

type CaptureProps = {
  onContextMenuCapture?: (event: SyntheticEvent<HTMLElement>) => void;
  onTouchStartCapture?: (event: SyntheticEvent<HTMLElement>) => void;
};

type Props = {
  select: (notificationId: string) => void;
  elementOf: (notificationId: string) => HTMLElement | undefined;
  toggleRead: (notificationId: string) => void;
  snooze: (notificationId: string) => void;
  remove: (notificationId: string) => void;
  toggleArchived: (notificationId: string) => void;
  disabled?: boolean;
  /** The element around the rows, each of which carries `data-notification-id`. */
  children: ReactElement<CaptureProps>;
};

/**
 * The context menu of the Inbox's rows (#704): right-click, long press, `Shift+F10` or the `ContextMenu` key. One menu
 * for the list, so rows stay cheap. A right-click beside the rows keeps the browser's own menu.
 */
export function InboxContextMenu(props: Props) {
  const { select, elementOf, toggleRead, snooze, remove, toggleArchived, disabled, children } = props;
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<string | null>(null);
  const pressed = useRef<string | null>(null);
  const afterClose = useRef<(() => void) | null>(null);
  const row = useRow('notification', target);
  const unread = row?.read_at === null;
  const archived = row !== undefined && row.archived_at !== null;

  const press = (event: SyntheticEvent<HTMLElement>) => {
    const item = (event.target as Element).closest<HTMLElement>('[data-notification-id]');
    pressed.current = item && event.currentTarget.contains(item) ? (item.dataset.notificationId ?? null) : null;
  };

  return (
    <ContextMenu
      open={open && row !== undefined}
      onOpenChange={(next) => {
        const key = pressed.current;
        if (!next) return setOpen(false);
        if (key === null) return;
        select(key);
        setTarget(key);
        setOpen(true);
      }}
      onOpenChangeComplete={(next) => {
        if (next) return;
        const then = afterClose.current;
        afterClose.current = null;
        then?.();
      }}
      disabled={disabled}
      popup={
        target && (
          <ContextMenuPopup
            label="Notification actions"
            items={[
              {
                id: 'open',
                label: 'Open',
                icon: IconArrowUpRight,
                onSelect: () => elementOf(target)?.querySelector<HTMLAnchorElement>('a')?.click(),
              },
              {
                id: 'toggle-read',
                label: unread ? 'Mark as read' : 'Mark as unread',
                icon: unread ? IconMailOpened : IconMail,
                shortcut: 'inbox.toggle-read',
                onSelect: () => toggleRead(target),
              },
              {
                id: 'snooze',
                label: 'Snooze…',
                icon: IconAlarm,
                shortcut: 'inbox.snooze',
                // A dialog, so once the menu is gone and no longer holds focus.
                onSelect: () => {
                  afterClose.current = () => snooze(target);
                },
              },
              {
                id: 'archive',
                label: archived ? 'Move to Inbox' : 'Archive',
                icon: archived ? IconArchiveOff : IconArchive,
                shortcut: 'inbox.archive',
                onSelect: () => toggleArchived(target),
              },
              {
                id: 'delete',
                label: 'Delete',
                icon: IconTrash,
                tone: 'danger',
                shortcut: 'inbox.delete',
                onSelect: () => remove(target),
              },
            ]}
            finalFocus={() => elementOf(target) ?? true}
          />
        )
      }
    >
      {cloneElement(children, {
        onContextMenuCapture: (event) => {
          press(event);
          // Beside the rows the event goes no further, so the browser shows its own menu.
          if (pressed.current === null) event.stopPropagation();
        },
        onTouchStartCapture: press,
      })}
    </ContextMenu>
  );
}
