'use client';

import { IconChecks } from '@tabler/icons-react';
import { useMemo } from 'react';
import type { MarkAllSeen } from '../lib/assignment/use-mark-seen';
import type { CommandSource } from '../lib/command-menu/commands';
import { Appear } from './appear';
import { Button } from './button';
import { useRegisterCommands } from './command-menu-provider';
import { Icon } from './icon';

/** Moves focus to the first row of the list, where it goes when the button that had it disappears. */
function focusList() {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-issue-id]')?.focus());
}

/**
 * The "Mark all as seen" text button of the My issues header (F16 step 3, components.md): small, no icon, left of
 * Filter, there only while something is unseen. Running it clears the dots and the sidebar count, so the button goes;
 * focus moves to the list so it isn't lost with it (accessibility.md, issue list).
 */
export function MarkAllSeenButton({ markAll }: { markAll: MarkAllSeen }) {
  return (
    // Opens and closes its width in the header as there comes to be something unseen, and no longer.
    <Appear>
      {markAll.visible && (
        <span className="motion-item [--collapse-gap:--spacing(3)] max-md:[--collapse-gap:--spacing(1)]">
          <span className="flex">
            <Button
              variant="text"
              size="small"
              // Below 768 px the header has room for the icon only; the words stay the button's name.
              className="max-md:min-h-11 max-md:min-w-11 max-md:px-0!"
              onClick={() => {
                void markAll.run();
                focusList();
              }}
            >
              <Icon as={IconChecks} className="md:hidden" />
              <span className="max-md:sr-only">Mark all as seen</span>
            </Button>
          </span>
        </span>
      )}
    </Appear>
  );
}

/** The polite live region that says "Marked all as seen" once the button went. Always mounted so it is announced. */
export function MarkAllSeenAnnouncement({ markAll }: { markAll: MarkAllSeen }) {
  return (
    <div role="status" aria-live="polite" className="sr-only">
      {markAll.announcement}
    </div>
  );
}

/** `⌘K` → "Mark all as seen", registered only while there is something to mark (the command stays when the button is hidden for width). */
export function useMarkAllSeenCommand(markAll: MarkAllSeen): void {
  const { visible, run } = markAll;
  const source = useMemo<CommandSource | null>(
    () =>
      visible
        ? {
            id: 'my-issues-mark-all-seen',
            commands: [
              {
                id: 'mark-all-seen',
                title: 'Mark all as seen',
                group: 'actions',
                icon: IconChecks,
                // It changes data on `Enter`, so only the start of its title finds it: `read` or `all`, meant for an
                // issue, must not run it (same rule as "Assign to me"). Two words are needed, so `mark`, the start of an issue's title
                // too, doesn't either.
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
