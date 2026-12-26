'use client';

import { IconChecks } from '@tabler/icons-react';
import { useMemo } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { usePhone } from '../lib/use-phone';
import { Button } from './button';
import { useRegisterCommands } from './command-menu-provider';
import { IconButton } from './icon-button';

/** Moves focus to the first row of the list, where it goes when the button that had it disappears. */
function focusList() {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-notification-id]')?.focus());
}

/**
 * The "Mark all as read" button of the Inbox header (P10, #436): a text button like "Mark all as seen" of My issues, an
 * icon on phones, there only while something is unread. Running it clears the dots and the sidebar count, so the button goes;
 * focus moves to the list so it isn't lost with it (accessibility.md, issue list). The words "Marked all as read" are
 * said by the shell's polite region (`announce`, from the mutation).
 */
export function MarkAllReadButton({ visible, run }: { visible: boolean; run: () => Promise<void> }) {
  const phone = usePhone();
  if (!visible) return null;
  const press = () => {
    void run();
    focusList();
  };
  // A phone header's actions are icons.
  return phone ? (
    <IconButton icon={IconChecks} label="Mark all as read" onClick={press} />
  ) : (
    <Button variant="text" onClick={press}>
      Mark all as read
    </Button>
  );
}

/** `⌘K` → "Mark all as read", registered only while there is something unread (the button may be hidden for width). */
export function useMarkAllReadCommand({ visible, run }: { visible: boolean; run: () => Promise<void> }): void {
  const source = useMemo<CommandSource | null>(
    () =>
      visible
        ? {
            id: 'inbox-mark-all-read',
            commands: [
              {
                id: 'mark-all-read',
                title: 'Mark all as read',
                group: 'actions',
                icon: IconChecks,
                // It changes data on `Enter`, so only the start of its title finds it, from the second word on: `read`
                // or `all`, meant for an issue, must not run it (same rule as "Mark all as seen").
                titleStartOnly: true,
                minQueryWords: 2,
                run: (menu) => {
                  menu.close();
                  void run();
                },
              },
            ],
          }
        : null,
    [visible, run],
  );
  useRegisterCommands(source);
}
