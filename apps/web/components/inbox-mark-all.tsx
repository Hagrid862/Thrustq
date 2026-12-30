'use client';

import { IconChecks } from '@tabler/icons-react';
import { useMemo } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { Appear } from './appear';
import { Button } from './button';
import { useRegisterCommands } from './command-menu-provider';

/** Moves focus to the first row of the list, where it goes when the button that had it disappears. */
function focusList() {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-notification-id]')?.focus());
}

/**
 * The "Mark all as read" text button of the Inbox header (P10, #436): small, no icon, like "Mark all as seen" of My
 * issues, there only while something is unread. Running it clears the dots and the sidebar count, so the button goes;
 * focus moves to the list so it isn't lost with it (accessibility.md, issue list). The words "Marked all as read" are
 * said by the shell's polite region (`announce`, from the mutation).
 */
export function MarkAllReadButton({ visible, run }: { visible: boolean; run: () => Promise<void> }) {
  return (
    <Appear>
      {visible && (
        // No room beside the header's other buttons below 360 px: the Inbox actions menu has it there too.
        <span className="motion-item [--collapse-gap:--spacing(3)] max-[22.5rem]:hidden">
          <span className="flex">
            <Button
              variant="text"
              size="small"
              onClick={() => {
                void run();
                focusList();
              }}
            >
              Mark all as read
            </Button>
          </span>
        </span>
      )}
    </Appear>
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
